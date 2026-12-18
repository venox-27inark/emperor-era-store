import base64
import json
import os
import random
import secrets
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import HTMLResponse, Response
from fastapi.staticfiles import StaticFiles

from database import BASE_DIR, get_connection, init_db
from models import (
    AddressRequest,
    AdminLoginRequest,
    CartAddRequest,
    CartUpdateRequest,
    CoupleComboCreateRequest,
    CouponApplyRequest,
    CouponApproveRequest,
    CouponCreateRequest,
    OrderStatusUpdateRequest,
    OrderVerifyRequest,
    PlaceOrderRequest,
    ProductUpsertRequest,
    SendOtpRequest,
    StoreSettingsUpdateRequest,
    VerifyOtpRequest,
)

# Configuration (override via environment variables in production)
SHOP_NAME = os.environ.get("SHOP_NAME", "Emperor Era")
UPI_ID = os.environ.get("UPI_ID", "hemant279@ptaxis")
ADMIN_USERNAME = os.environ.get("ADMIN_USERNAME", "admin")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "admin123")
ADMIN_ALERT_PHONE = os.environ.get("ADMIN_ALERT_PHONE", "9876543210")
COD_DELIVERY_CHARGE = float(os.environ.get("COD_DELIVERY_CHARGE", "49"))
# Optional comma-separated pincodes for local-city-only delivery (empty = Pan-India)
ALLOWED_PINCODES = {
    p.strip() for p in os.environ.get("ALLOWED_PINCODES", "").split(",") if p.strip()
}

STATIC_DIR = BASE_DIR / "static"
UPLOADS_DIR = STATIC_DIR / "uploads"
TEMPLATES_DIR = BASE_DIR / "templates"
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title=f"{SHOP_NAME} E-Commerce API")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.on_event("startup")
def on_startup() -> None:
    init_db()


def compute_final_price(price: float, discount_percent: float) -> float:
    return round(price * (1.0 - (discount_percent / 100.0)), 2)


def get_runtime_settings(conn) -> dict:
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    saved = {r["key"]: r["value"] for r in rows}
    return {
        "shop_name": saved.get("shop_name", SHOP_NAME),
        "upi_id": saved.get("upi_id", UPI_ID),
        "whatsapp_number": saved.get("whatsapp_number", ADMIN_ALERT_PHONE),
        "cod_delivery_charge": float(saved.get("cod_delivery_charge", COD_DELIVERY_CHARGE)),
        "admin_password": saved.get("admin_password", ADMIN_PASSWORD),
    }


def serialize_product(row) -> dict:
    d = dict(row)
    d["final_price"] = compute_final_price(d["price"], d["discount_percent"])
    d["in_stock"] = d["stock"] > 0
    try:
        imgs = json.loads(d.get("images_json") or "[]")
        if not isinstance(imgs, list):
            imgs = []
    except Exception:
        imgs = []
    if not imgs and d.get("image_url"):
        imgs = [d["image_url"]]
    d["images"] = imgs
    if imgs and not d.get("image_url"):
        d["image_url"] = imgs[0]
    try:
        sizes = json.loads(d.get("sizes_json") or "[]")
        if not isinstance(sizes, list):
            sizes = []
    except Exception:
        sizes = []
    d["sizes"] = sizes
    return d


def log_alert(conn, order_code: str, recipient_type: str, phone: str, channel: str, message: str) -> None:
    now = datetime.now().isoformat(timespec="seconds")
    conn.execute(
        """
        INSERT INTO alert_logs (order_code, recipient_type, recipient_phone, channel, message, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (order_code, recipient_type, phone, channel, message, now),
    )


def get_current_user(authorization: Optional[str] = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Login required. Please verify your mobile number.")
    token = authorization.split(" ", 1)[1].strip()
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT u.id, u.phone, u.name, s.token
            FROM user_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
            """,
            (token,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Session expired. Please login again.")
        return dict(row)
    finally:
        conn.close()


def get_current_admin(x_admin_token: Optional[str] = Header(default=None)) -> dict:
    if not x_admin_token:
        raise HTTPException(status_code=401, detail="Admin authentication required.")
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT username, token FROM admin_sessions WHERE token = ?",
            (x_admin_token,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Invalid or expired admin session.")
        return dict(row)
    finally:
        conn.close()


# -------------------- HTML Pages --------------------

@app.get("/", response_class=HTMLResponse)
def serve_storefront():
    return (TEMPLATES_DIR / "index.html").read_text(encoding="utf-8")


@app.get("/admin", response_class=HTMLResponse)
def serve_admin():
    return (TEMPLATES_DIR / "admin.html").read_text(encoding="utf-8")


@app.get("/invoice/{order_code}", response_class=HTMLResponse)
def serve_invoice(order_code: str):
    conn = get_connection()
    try:
        order = conn.execute(
            "SELECT * FROM orders WHERE order_code = ?", (order_code.strip().upper(),)
        ).fetchone()
        if not order:
            return HTMLResponse("<h2>Order not found</h2>", status_code=404)

        order_dict = dict(order)
        items = json.loads(order_dict["items_json"])
        template = (TEMPLATES_DIR / "invoice.html").read_text(encoding="utf-8")

        rows_html = ""
        for idx, item in enumerate(items, start=1):
            rows_html += (
                f"<tr>"
                f"<td>{idx}</td>"
                f"<td>{item['title']}</td>"
                f"<td style='text-align:center'>{item['quantity']}</td>"
                f"<td style='text-align:right'>₹{item['unit_price']:,.2f}</td>"
                f"<td style='text-align:right'>₹{item['line_total']:,.2f}</td>"
                f"</tr>"
            )

        replacements = {
            "{{SHOP_NAME}}": SHOP_NAME,
            "{{ORDER_CODE}}": order_dict["order_code"],
            "{{ORDER_DATE}}": order_dict["created_at"].replace("T", " "),
            "{{CUSTOMER_NAME}}": order_dict["customer_name"],
            "{{CUSTOMER_PHONE}}": order_dict["customer_phone"],
            "{{SHIPPING_ADDRESS}}": order_dict["shipping_address"],
            "{{PINCODE}}": order_dict["pincode"],
            "{{PAYMENT_MODE}}": "Online Payment (Prepaid)" if order_dict["payment_mode"] == "ONLINE" else "Cash on Delivery (COD)",
            "{{PAYMENT_STATUS}}": order_dict["payment_status"],
            "{{ORDER_STATUS}}": order_dict["order_status"],
            "{{ITEM_ROWS}}": rows_html,
            "{{SUBTOTAL}}": f"₹{order_dict['subtotal']:,.2f}",
            "{{DISCOUNT_ROW}}": (
                f"<div class='totals-row' style='color:#059669;'><span>Coupon ({order_dict['coupon_code']})</span>"
                f"<span>-₹{order_dict['discount_amount']:,.2f}</span></div>"
                if order_dict.get("discount_amount", 0) > 0
                else ""
            ),
            "{{DELIVERY_CHARGE}}": "FREE" if order_dict["delivery_charge"] == 0 else f"₹{order_dict['delivery_charge']:,.2f}",
            "{{TOTAL_AMOUNT}}": f"₹{order_dict['total_amount']:,.2f}",
        }
        for key, val in replacements.items():
            template = template.replace(key, str(val))
        return HTMLResponse(template)
    finally:
        conn.close()


# -------------------- Public Shop & Products --------------------

@app.get("/api/config")
def get_shop_config():
    conn = get_connection()
    try:
        cfg = get_runtime_settings(conn)
        return {
            "shop_name": cfg["shop_name"],
            "upi_id": cfg["upi_id"],
            "upi_qr_url": "/static/images/upi-qr.jpg",
            "whatsapp_number": cfg["whatsapp_number"],
            "cod_delivery_charge": cfg["cod_delivery_charge"],
            "online_delivery_charge": 0.0,
            "allowed_pincodes": sorted(ALLOWED_PINCODES),
        }
    finally:
        conn.close()


def evaluate_coupon(conn, raw_code: str, subtotal: float) -> tuple[str, float, dict]:
    code = raw_code.strip().upper()
    row = conn.execute("SELECT * FROM coupons WHERE code = ?", (code,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Invalid coupon code.")
    if row["is_approved"] != 1:
        raise HTTPException(status_code=400, detail="This coupon is pending admin approval or disabled.")
    if subtotal < row["min_order"]:
        raise HTTPException(
            status_code=400,
            detail=f"Minimum order of ₹{row['min_order']:,.0f} required for coupon {code}.",
        )
    if row["discount_type"] == "PERCENT":
        discount = round(subtotal * (row["discount_value"] / 100.0), 2)
    else:
        discount = round(min(subtotal, row["discount_value"]), 2)
    return code, discount, dict(row)


@app.post("/api/coupons/apply")
def apply_coupon(payload: CouponApplyRequest):
    conn = get_connection()
    try:
        code, discount, coupon = evaluate_coupon(conn, payload.code, payload.subtotal)
        return {
            "code": code,
            "discount_amount": discount,
            "discount_type": coupon["discount_type"],
            "discount_value": coupon["discount_value"],
            "message": f"Coupon {code} applied! You saved ₹{discount:,.2f}.",
        }
    finally:
        conn.close()


@app.get("/api/products")
def list_products(search: str = "", category: str = "", subcategory: str = ""):
    conn = get_connection()
    try:
        query = "SELECT * FROM products WHERE is_active = 1"
        params = []
        if category and category != "All":
            query += " AND category = ?"
            params.append(category)
        if subcategory and not subcategory.startswith("All"):
            query += " AND subcategory = ?"
            params.append(subcategory)
        if search.strip():
            query += " AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(category) LIKE ?)"
            like = f"%{search.strip().lower()}%"
            params.extend([like, like, like])
        query += " ORDER BY id DESC"
        rows = conn.execute(query, params).fetchall()
        categories = [
            r[0]
            for r in conn.execute(
                "SELECT DISTINCT category FROM products WHERE is_active = 1 ORDER BY category"
            ).fetchall()
        ]
        return {
            "products": [serialize_product(r) for r in rows],
            "categories": categories,
        }
    finally:
        conn.close()


@app.get("/api/products/{product_id}")
def get_product(product_id: int):
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM products WHERE id = ? AND is_active = 1", (product_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Product not found.")
        return serialize_product(row)
    finally:
        conn.close()


# -------------------- Couple Combos --------------------

COUPLE_COMBO_SLOTS = [
    {"key": "women_dress", "label": "Women Dress", "group": "Women"},
    {"key": "women_top", "label": "Women Top", "group": "Women"},
    {"key": "women_bottom", "label": "Women Bottom", "group": "Women"},
    {"key": "women_shoes", "label": "Women Shoes", "group": "Women"},
    {"key": "women_bracelet", "label": "Women Bracelet", "group": "Women Accessories"},
    {"key": "women_necklace", "label": "Women Necklace", "group": "Women Accessories"},
    {"key": "women_earpin", "label": "Women Earpin", "group": "Women Accessories"},
    {"key": "women_nosepin", "label": "Women Nose Pin", "group": "Women Accessories"},
    {"key": "male_top", "label": "Male Top", "group": "Men"},
    {"key": "male_bottom", "label": "Male Bottom", "group": "Men"},
    {"key": "male_shoes", "label": "Male Shoes", "group": "Men"},
    {"key": "male_bracelet", "label": "Male Bracelet", "group": "Men Accessories"},
    {"key": "male_necklace", "label": "Male Necklace", "group": "Men Accessories"},
]


def serialize_couple_combo(conn, row) -> dict:
    d = dict(row)
    raw_slots = json.loads(d.get("slots_json") or "{}")
    resolved_slots = []
    raw_total = 0.0
    all_in_stock = True
    for slot_def in COUPLE_COMBO_SLOTS:
        pid = raw_slots.get(slot_def["key"])
        if not pid:
            continue
        prod = conn.execute(
            "SELECT * FROM products WHERE id = ? AND is_active = 1", (pid,)
        ).fetchone()
        if not prod:
            continue
        sp = serialize_product(prod)
        raw_total += sp["final_price"]
        if sp["stock"] <= 0:
            all_in_stock = False
        resolved_slots.append(
            {
                "slot_key": slot_def["key"],
                "slot_label": slot_def["label"],
                "group": slot_def["group"],
                "product": sp,
            }
        )
    disc = float(d.get("discount_percent") or 0)
    final_total = round(raw_total * (1.0 - disc / 100.0), 2)
    return {
        "id": d["id"],
        "title": d["title"],
        "description": d["description"],
        "discount_percent": disc,
        "items": resolved_slots,
        "raw_total": round(raw_total, 2),
        "final_total": final_total,
        "all_in_stock": all_in_stock and len(resolved_slots) > 0,
        "created_at": d["created_at"],
    }


@app.get("/api/couple-combos")
def list_couple_combos():
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM couple_combos WHERE is_active = 1 ORDER BY id DESC"
        ).fetchall()
        return {
            "slots_schema": COUPLE_COMBO_SLOTS,
            "combos": [serialize_couple_combo(conn, r) for r in rows],
        }
    finally:
        conn.close()


# -------------------- Phone + OTP Auth --------------------

@app.post("/api/auth/send-otp")
def send_otp(payload: SendOtpRequest):
    otp = f"{random.randint(100000, 999999)}"
    expires_at = (datetime.now() + timedelta(minutes=5)).isoformat(timespec="seconds")
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO otp_codes (phone, otp, expires_at, verified) VALUES (?, ?, ?, 0)",
            (payload.phone, otp, expires_at),
        )
        conn.commit()
    finally:
        conn.close()

    # In production, integrate Fast2SMS / MSG91 / Firebase Phone Auth here.
    print(f"[OTP TEST MODE] Mobile: +91-{payload.phone} | OTP: {otp}")
    return {
        "message": f"OTP sent to +91-{payload.phone}",
        "demo_otp": otp,
        "expires_in_seconds": 300,
    }


@app.post("/api/auth/verify-otp")
def verify_otp(payload: VerifyOtpRequest):
    conn = get_connection()
    try:
        row = conn.execute(
            """
            SELECT * FROM otp_codes
            WHERE phone = ? AND verified = 0
            ORDER BY id DESC LIMIT 1
            """,
            (payload.phone,),
        ).fetchone()

        if not row:
            raise HTTPException(status_code=400, detail="No active OTP found. Please request a new OTP.")
        if datetime.now() > datetime.fromisoformat(row["expires_at"]):
            raise HTTPException(status_code=400, detail="OTP expired. Please request a new OTP.")
        if row["otp"] != payload.otp:
            raise HTTPException(status_code=400, detail="Invalid OTP. Please check and try again.")

        conn.execute("UPDATE otp_codes SET verified = 1 WHERE id = ?", (row["id"],))

        user = conn.execute("SELECT * FROM users WHERE phone = ?", (payload.phone,)).fetchone()
        now = datetime.now().isoformat(timespec="seconds")
        if not user:
            cur = conn.execute(
                "INSERT INTO users (phone, name, created_at) VALUES (?, '', ?)",
                (payload.phone, now),
            )
            user_id = cur.lastrowid
            user_name = ""
        else:
            user_id = user["id"]
            user_name = user["name"]

        token = secrets.token_urlsafe(32)
        conn.execute(
            "INSERT INTO user_sessions (token, user_id, phone, created_at) VALUES (?, ?, ?, ?)",
            (token, user_id, payload.phone, now),
        )
        conn.commit()

        addresses = conn.execute(
            "SELECT * FROM addresses WHERE user_id = ? ORDER BY id DESC", (user_id,)
        ).fetchall()

        return {
            "token": token,
            "user": {"id": user_id, "phone": payload.phone, "name": user_name},
            "addresses": [dict(a) for a in addresses],
        }
    finally:
        conn.close()


@app.get("/api/auth/me")
def get_me(user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        addresses = conn.execute(
            "SELECT * FROM addresses WHERE user_id = ? ORDER BY id DESC", (user["id"],)
        ).fetchall()
        return {
            "user": {"id": user["id"], "phone": user["phone"], "name": user["name"]},
            "addresses": [dict(a) for a in addresses],
        }
    finally:
        conn.close()


@app.post("/api/auth/logout")
def logout(user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        conn.execute("DELETE FROM user_sessions WHERE token = ?", (user["token"],))
        conn.commit()
        return {"message": "Logged out"}
    finally:
        conn.close()


# -------------------- Cart System --------------------

def build_cart_response(conn, user_id: int) -> dict:
    cfg = get_runtime_settings(conn)
    rows = conn.execute(
        """
        SELECT c.id as cart_id, c.quantity, c.selected_size, p.*
        FROM cart_items c
        JOIN products p ON p.id = c.product_id
        WHERE c.user_id = ? AND p.is_active = 1
        ORDER BY c.id DESC
        """,
        (user_id,),
    ).fetchall()

    items = []
    subtotal = 0.0
    total_qty = 0
    for r in rows:
        unit_price = compute_final_price(r["price"], r["discount_percent"])
        qty = min(r["quantity"], r["stock"]) if r["stock"] > 0 else 0
        line_total = round(unit_price * qty, 2)
        subtotal += line_total
        total_qty += qty
        items.append(
            {
                "product_id": r["id"],
                "title": r["title"],
                "selected_size": r["selected_size"] or "",
                "image_url": r["image_url"],
                "price": r["price"],
                "discount_percent": r["discount_percent"],
                "unit_price": unit_price,
                "stock": r["stock"],
                "quantity": r["quantity"],
                "line_total": line_total,
            }
        )
    return {
        "items": items,
        "subtotal": round(subtotal, 2),
        "total_items": total_qty,
        "cod_delivery_charge": cfg["cod_delivery_charge"],
    }


@app.get("/api/cart")
def get_cart(user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        return build_cart_response(conn, user["id"])
    finally:
        conn.close()


@app.post("/api/cart/add")
def add_to_cart(payload: CartAddRequest, user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        product = conn.execute(
            "SELECT * FROM products WHERE id = ? AND is_active = 1", (payload.product_id,)
        ).fetchone()
        if not product:
            raise HTTPException(status_code=404, detail="Product not found.")
        if product["stock"] <= 0:
            raise HTTPException(status_code=400, detail="This product is currently Out of Stock.")

        size = payload.selected_size.strip()
        existing = conn.execute(
            "SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ? AND selected_size = ?",
            (user["id"], payload.product_id, size),
        ).fetchone()
        new_qty = (existing["quantity"] if existing else 0) + payload.quantity
        if new_qty > product["stock"]:
            raise HTTPException(
                status_code=400,
                detail=f"Only {product['stock']} units available in stock.",
            )

        now = datetime.now().isoformat(timespec="seconds")
        if existing:
            conn.execute(
                "UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                (new_qty, now, user["id"], payload.product_id, size),
            )
        else:
            conn.execute(
                "INSERT INTO cart_items (user_id, product_id, selected_size, quantity, updated_at) VALUES (?, ?, ?, ?, ?)",
                (user["id"], payload.product_id, size, new_qty, now),
            )
        conn.commit()
        return build_cart_response(conn, user["id"])
    finally:
        conn.close()


@app.post("/api/cart/add-bulk")
def add_bulk_to_cart(payload: dict, user: dict = Depends(get_current_user)):
    items = payload.get("items") or []
    if not items:
        raise HTTPException(status_code=400, detail="Please select at least 1 item for your Couple Combo.")
    conn = get_connection()
    try:
        now = datetime.now().isoformat(timespec="seconds")
        for entry in items:
            pid = int(entry.get("product_id"))
            qty = max(1, int(entry.get("quantity", 1)))
            size = str(entry.get("selected_size") or "").strip()
            product = conn.execute(
                "SELECT * FROM products WHERE id = ? AND is_active = 1", (pid,)
            ).fetchone()
            if not product:
                raise HTTPException(status_code=404, detail="One of the selected products was not found.")
            if product["stock"] <= 0:
                raise HTTPException(status_code=400, detail=f"'{product['title']}' is Out of Stock.")
            existing = conn.execute(
                "SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                (user["id"], pid, size),
            ).fetchone()
            new_qty = (existing["quantity"] if existing else 0) + qty
            if new_qty > product["stock"]:
                raise HTTPException(
                    status_code=400,
                    detail=f"Only {product['stock']} units available for '{product['title']}'.",
                )
            if existing:
                conn.execute(
                    "UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                    (new_qty, now, user["id"], pid, size),
                )
            else:
                conn.execute(
                    "INSERT INTO cart_items (user_id, product_id, selected_size, quantity, updated_at) VALUES (?, ?, ?, ?, ?)",
                    (user["id"], pid, size, new_qty, now),
                )
        conn.commit()
        return build_cart_response(conn, user["id"])
    finally:
        conn.close()


@app.post("/api/cart/update")
def update_cart(payload: CartUpdateRequest, user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        size = payload.selected_size.strip()
        if payload.quantity == 0:
            conn.execute(
                "DELETE FROM cart_items WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                (user["id"], payload.product_id, size),
            )
        else:
            product = conn.execute(
                "SELECT stock FROM products WHERE id = ? AND is_active = 1", (payload.product_id,)
            ).fetchone()
            if not product:
                raise HTTPException(status_code=404, detail="Product not found.")
            if payload.quantity > product["stock"]:
                raise HTTPException(
                    status_code=400,
                    detail=f"Only {product['stock']} units available in stock.",
                )
            now = datetime.now().isoformat(timespec="seconds")
            conn.execute(
                "UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                (payload.quantity, now, user["id"], payload.product_id, size),
            )
        conn.commit()
        return build_cart_response(conn, user["id"])
    finally:
        conn.close()


@app.post("/api/cart/add-bulk")
def add_bulk_to_cart(payload: dict, user: dict = Depends(get_current_user)):
    items = payload.get("items") or []
    if not items:
        raise HTTPException(status_code=400, detail="Please select at least 1 item for your Couple Combo.")
    conn = get_connection()
    try:
        now = datetime.now().isoformat(timespec="seconds")
        for entry in items:
            pid = int(entry.get("product_id"))
            qty = max(1, int(entry.get("quantity", 1)))
            size = str(entry.get("selected_size") or "").strip()
            product = conn.execute(
                "SELECT * FROM products WHERE id = ? AND is_active = 1", (pid,)
            ).fetchone()
            if not product:
                raise HTTPException(status_code=404, detail="One of the selected products was not found.")
            if product["stock"] <= 0:
                raise HTTPException(status_code=400, detail=f"'{product['title']}' is Out of Stock.")
            existing = conn.execute(
                "SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                (user["id"], pid, size),
            ).fetchone()
            new_qty = (existing["quantity"] if existing else 0) + qty
            if new_qty > product["stock"]:
                raise HTTPException(
                    status_code=400,
                    detail=f"Only {product['stock']} units available for '{product['title']}'.",
                )
            if existing:
                conn.execute(
                    "UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                    (new_qty, now, user["id"], pid, size),
                )
            else:
                conn.execute(
                    "INSERT INTO cart_items (user_id, product_id, selected_size, quantity, updated_at) VALUES (?, ?, ?, ?, ?)",
                    (user["id"], pid, size, new_qty, now),
                )
        conn.commit()
        return build_cart_response(conn, user["id"])
    finally:
        conn.close()


@app.delete("/api/cart/clear")
def clear_cart(user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        conn.execute("DELETE FROM cart_items WHERE user_id = ?", (user["id"],))
        conn.commit()
        return build_cart_response(conn, user["id"])
    finally:
        conn.close()


@app.post("/api/cart/add-bulk")
def add_bulk_to_cart(payload: dict, user: dict = Depends(get_current_user)):
    items = payload.get("items") or []
    if not items:
        raise HTTPException(status_code=400, detail="Please select at least 1 item for your Couple Combo.")
    conn = get_connection()
    try:
        now = datetime.now().isoformat(timespec="seconds")
        for entry in items:
            pid = int(entry.get("product_id"))
            qty = max(1, int(entry.get("quantity", 1)))
            size = str(entry.get("selected_size") or "").strip()
            product = conn.execute(
                "SELECT * FROM products WHERE id = ? AND is_active = 1", (pid,)
            ).fetchone()
            if not product:
                raise HTTPException(status_code=404, detail="One of the selected products was not found.")
            if product["stock"] <= 0:
                raise HTTPException(status_code=400, detail=f"'{product['title']}' is Out of Stock.")
            existing = conn.execute(
                "SELECT quantity FROM cart_items WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                (user["id"], pid, size),
            ).fetchone()
            new_qty = (existing["quantity"] if existing else 0) + qty
            if new_qty > product["stock"]:
                raise HTTPException(
                    status_code=400,
                    detail=f"Only {product['stock']} units available for '{product['title']}'.",
                )
            if existing:
                conn.execute(
                    "UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND product_id = ? AND selected_size = ?",
                    (new_qty, now, user["id"], pid, size),
                )
            else:
                conn.execute(
                    "INSERT INTO cart_items (user_id, product_id, selected_size, quantity, updated_at) VALUES (?, ?, ?, ?, ?)",
                    (user["id"], pid, size, new_qty, now),
                )
        conn.commit()
        return build_cart_response(conn, user["id"])
    finally:
        conn.close()


# -------------------- Addresses --------------------

@app.get("/api/addresses")
def list_addresses(user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM addresses WHERE user_id = ? ORDER BY id DESC", (user["id"],)
        ).fetchall()
        return {"addresses": [dict(r) for r in rows]}
    finally:
        conn.close()


@app.post("/api/addresses")
def save_address(payload: AddressRequest, user: dict = Depends(get_current_user)):
    if ALLOWED_PINCODES and payload.pincode not in ALLOWED_PINCODES:
        raise HTTPException(
            status_code=400,
            detail=f"Sorry, delivery is currently available only for pincodes: {', '.join(sorted(ALLOWED_PINCODES))}",
        )
    conn = get_connection()
    try:
        now = datetime.now().isoformat(timespec="seconds")
        conn.execute("UPDATE addresses SET is_default = 0 WHERE user_id = ?", (user["id"],))
        cur = conn.execute(
            """
            INSERT INTO addresses (
                user_id, full_name, phone, house_street, landmark, city, state, pincode, is_default, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                user["id"],
                payload.full_name.strip(),
                payload.phone,
                payload.house_street.strip(),
                payload.landmark.strip(),
                payload.city.strip(),
                payload.state.strip(),
                payload.pincode,
                now,
            ),
        )
        conn.execute("UPDATE users SET name = ? WHERE id = ?", (payload.full_name.strip(), user["id"]))
        conn.commit()
        saved = conn.execute("SELECT * FROM addresses WHERE id = ?", (cur.lastrowid,)).fetchone()
        return {"address": dict(saved)}
    finally:
        conn.close()


# -------------------- Orders & Tracking --------------------

@app.post("/api/orders")
def place_order(payload: PlaceOrderRequest, user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        # Resolve address (either existing saved address_id or new address payload)
        if payload.address_id:
            addr = conn.execute(
                "SELECT * FROM addresses WHERE id = ? AND user_id = ?",
                (payload.address_id, user["id"]),
            ).fetchone()
            if not addr:
                raise HTTPException(status_code=404, detail="Selected address not found.")
            addr_dict = dict(addr)
        elif payload.address:
            if ALLOWED_PINCODES and payload.address.pincode not in ALLOWED_PINCODES:
                raise HTTPException(
                    status_code=400,
                    detail=f"Delivery unavailable at pincode {payload.address.pincode}.",
                )
            now_addr = datetime.now().isoformat(timespec="seconds")
            conn.execute("UPDATE addresses SET is_default = 0 WHERE user_id = ?", (user["id"],))
            cur_addr = conn.execute(
                """
                INSERT INTO addresses (
                    user_id, full_name, phone, house_street, landmark, city, state, pincode, is_default, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    user["id"],
                    payload.address.full_name.strip(),
                    payload.address.phone,
                    payload.address.house_street.strip(),
                    payload.address.landmark.strip(),
                    payload.address.city.strip(),
                    payload.address.state.strip(),
                    payload.address.pincode,
                    now_addr,
                ),
            )
            conn.execute(
                "UPDATE users SET name = ? WHERE id = ?",
                (payload.address.full_name.strip(), user["id"]),
            )
            addr_dict = dict(
                conn.execute("SELECT * FROM addresses WHERE id = ?", (cur_addr.lastrowid,)).fetchone()
            )
        else:
            raise HTTPException(status_code=400, detail="Please provide a delivery address.")

        cart_rows = conn.execute(
            """
            SELECT c.quantity, c.selected_size, p.*
            FROM cart_items c
            JOIN products p ON p.id = c.product_id
            WHERE c.user_id = ? AND p.is_active = 1
            """,
            (user["id"],),
        ).fetchall()

        if not cart_rows:
            raise HTTPException(status_code=400, detail="Your cart is empty.")

        cfg = get_runtime_settings(conn)
        order_items = []
        subtotal = 0.0
        for row in cart_rows:
            if row["stock"] < row["quantity"]:
                raise HTTPException(
                    status_code=400,
                    detail=f"Insufficient stock for '{row['title']}'. Available: {row['stock']}",
                )
            unit_price = compute_final_price(row["price"], row["discount_percent"])
            line_total = round(unit_price * row["quantity"], 2)
            subtotal += line_total
            size_label = f" (Size: {row['selected_size']})" if row["selected_size"] else ""
            order_items.append(
                {
                    "product_id": row["id"],
                    "title": f"{row['title']}{size_label}",
                    "selected_size": row["selected_size"] or "",
                    "quantity": row["quantity"],
                    "unit_price": unit_price,
                    "line_total": line_total,
                    "image_url": row["image_url"],
                }
            )

        # Deduct stock atomically
        for item in order_items:
            conn.execute(
                "UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?",
                (item["quantity"], item["product_id"], item["quantity"]),
            )

        discount_amount = 0.0
        applied_coupon = ""
        if payload.coupon_code and payload.coupon_code.strip():
            applied_coupon, discount_amount, _ = evaluate_coupon(
                conn, payload.coupon_code, round(subtotal, 2)
            )

        if payload.payment_mode == "ONLINE":
            utr = (payload.payment_ref or "").strip()
            if len(utr) < 8:
                raise HTTPException(
                    status_code=400,
                    detail="Please enter your valid UPI Transaction / UTR Reference No. (at least 8 characters) to verify payment.",
                )
            payment_status = "VERIFYING"
            payment_ref = utr
        else:
            payment_status = "COD_DUE"
            payment_ref = "COD"

        initial_order_status = "Awaiting Verification"

        delivery_charge = 0.0 if payload.payment_mode == "ONLINE" else cfg["cod_delivery_charge"]
        total_amount = round(max(0.0, subtotal - discount_amount) + delivery_charge, 2)

        order_code = f"ORD-{datetime.now().strftime('%Y%m%d')}-{secrets.token_hex(2).upper()}"
        landmark_str = f", Near {addr_dict['landmark']}" if addr_dict.get("landmark") else ""
        full_address_str = (
            f"{addr_dict['house_street']}{landmark_str}, "
            f"{addr_dict['city']}, {addr_dict['state']} - {addr_dict['pincode']}"
        )
        now = datetime.now().isoformat(timespec="seconds")

        conn.execute(
            """
            INSERT INTO orders (
                order_code, user_id, customer_name, customer_phone, shipping_address, pincode,
                items_json, subtotal, coupon_code, discount_amount, delivery_charge, total_amount, payment_mode,
                payment_status, payment_ref, order_status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                order_code,
                user["id"],
                addr_dict["full_name"],
                user["phone"],
                full_address_str,
                addr_dict["pincode"],
                json.dumps(order_items),
                round(subtotal, 2),
                applied_coupon,
                discount_amount,
                delivery_charge,
                total_amount,
                payload.payment_mode,
                payment_status,
                payment_ref,
                initial_order_status,
                now,
                now,
            ),
        )

        # Clear cart
        conn.execute("DELETE FROM cart_items WHERE user_id = ?", (user["id"],))

        # Simulated WhatsApp / SMS alerts for Customer & Admin
        cust_msg = (
            f"Hi {addr_dict['full_name']}, your {SHOP_NAME} order {order_code} of ₹{total_amount:,.2f} "
            f"({payload.payment_mode}) is received and Awaiting Verification. Track at /?track={order_code}"
        )
        admin_msg = (
            f"VERIFY ORDER {order_code}! Customer: {addr_dict['full_name']} (+91-{user['phone']}), "
            f"Amount: ₹{total_amount:,.2f} ({payload.payment_mode}, Ref: {payment_ref}). Please verify & accept."
        )
        log_alert(conn, order_code, "CUSTOMER", user["phone"], "WhatsApp/SMS", cust_msg)
        log_alert(conn, order_code, "ADMIN", ADMIN_ALERT_PHONE, "WhatsApp/SMS", admin_msg)

        conn.commit()
        created = conn.execute("SELECT * FROM orders WHERE order_code = ?", (order_code,)).fetchone()
        res = dict(created)
        res["items"] = order_items
        res["customer_alert"] = cust_msg
        return {"order": res}
    finally:
        conn.close()


@app.get("/api/orders/my")
def my_orders(user: dict = Depends(get_current_user)):
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC", (user["id"],)
        ).fetchall()
        orders = []
        for r in rows:
            d = dict(r)
            d["items"] = json.loads(d["items_json"])
            orders.append(d)
        return {"orders": orders}
    finally:
        conn.close()


@app.get("/api/orders/track/{order_code}")
def track_order(order_code: str):
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM orders WHERE order_code = ?", (order_code.strip().upper(),)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Order ID not found.")
        d = dict(row)
        d["items"] = json.loads(d["items_json"])
        return {"order": d}
    finally:
        conn.close()


# -------------------- Admin Panel APIs --------------------

@app.post("/api/admin/login")
def admin_login(payload: AdminLoginRequest):
    conn = get_connection()
    try:
        cfg = get_runtime_settings(conn)
        if payload.username != ADMIN_USERNAME or payload.password != cfg["admin_password"]:
            raise HTTPException(status_code=401, detail="Invalid Admin ID or Password.")
        token = secrets.token_urlsafe(32)
        now = datetime.now().isoformat(timespec="seconds")
        conn.execute(
            "INSERT INTO admin_sessions (token, username, created_at) VALUES (?, ?, ?)",
            (token, payload.username, now),
        )
        conn.commit()
        return {"token": token, "username": payload.username}
    finally:
        conn.close()


@app.get("/api/admin/me")
def admin_me(admin: dict = Depends(get_current_admin)):
    return {"username": admin["username"]}


@app.get("/api/admin/stats")
def admin_stats(admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        total_orders = conn.execute("SELECT COUNT(*) FROM orders").fetchone()[0]
        pending_orders = conn.execute(
            "SELECT COUNT(*) FROM orders WHERE order_status IN ('Awaiting Verification', 'Pending')"
        ).fetchone()[0]
        total_revenue = conn.execute(
            "SELECT COALESCE(SUM(total_amount), 0) FROM orders WHERE order_status != 'Cancelled'"
        ).fetchone()[0]
        out_of_stock = conn.execute(
            "SELECT COUNT(*) FROM products WHERE is_active = 1 AND stock = 0"
        ).fetchone()[0]
        low_stock = conn.execute(
            "SELECT COUNT(*) FROM products WHERE is_active = 1 AND stock > 0 AND stock <= 3"
        ).fetchone()[0]
        total_products = conn.execute(
            "SELECT COUNT(*) FROM products WHERE is_active = 1"
        ).fetchone()[0]
        alerts = conn.execute(
            "SELECT * FROM alert_logs ORDER BY id DESC LIMIT 15"
        ).fetchall()
        return {
            "total_orders": total_orders,
            "pending_orders": pending_orders,
            "total_revenue": round(total_revenue, 2),
            "out_of_stock": out_of_stock,
            "low_stock": low_stock,
            "total_products": total_products,
            "recent_alerts": [dict(a) for a in alerts],
        }
    finally:
        conn.close()


@app.get("/api/admin/products")
def admin_list_products(admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM products WHERE is_active = 1 ORDER BY id DESC"
        ).fetchall()
        return {"products": [serialize_product(r) for r in rows]}
    finally:
        conn.close()


@app.post("/api/admin/products")
def admin_create_product(payload: ProductUpsertRequest, admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        now = datetime.now().isoformat(timespec="seconds")
        imgs = [u.strip() for u in payload.images if u.strip()]
        if not imgs:
            imgs = [payload.image_url.strip() or "/static/images/default.svg"]
        primary_img = imgs[0]
        sizes = [s.strip() for s in payload.sizes if s.strip()]
        cur = conn.execute(
            """
            INSERT INTO products (
                title, category, subcategory, description, price, discount_percent, stock, image_url, images_json, sizes_json, combo_slot, is_active, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                payload.title.strip(),
                payload.category.strip(),
                payload.subcategory.strip(),
                payload.description.strip(),
                payload.price,
                payload.discount_percent,
                payload.stock,
                primary_img,
                json.dumps(imgs),
                json.dumps(sizes),
                payload.combo_slot.strip(),
                now,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM products WHERE id = ?", (cur.lastrowid,)).fetchone()
        return {"product": serialize_product(row)}
    finally:
        conn.close()


@app.put("/api/admin/products/{product_id}")
def admin_update_product(
    product_id: int, payload: ProductUpsertRequest, admin: dict = Depends(get_current_admin)
):
    conn = get_connection()
    try:
        existing = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Product not found.")
        imgs = [u.strip() for u in payload.images if u.strip()]
        if not imgs:
            fallback = payload.image_url.strip() or existing["image_url"]
            imgs = [fallback] if fallback else []
        primary_img = imgs[0] if imgs else existing["image_url"]
        sizes = [s.strip() for s in payload.sizes if s.strip()]
        conn.execute(
            """
            UPDATE products
            SET title = ?, category = ?, subcategory = ?, description = ?, price = ?, discount_percent = ?, stock = ?, image_url = ?, images_json = ?, sizes_json = ?, combo_slot = ?
            WHERE id = ?
            """,
            (
                payload.title.strip(),
                payload.category.strip(),
                payload.subcategory.strip(),
                payload.description.strip(),
                payload.price,
                payload.discount_percent,
                payload.stock,
                primary_img,
                json.dumps(imgs),
                json.dumps(sizes),
                payload.combo_slot.strip(),
                product_id,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        return {"product": serialize_product(row)}
    finally:
        conn.close()


@app.delete("/api/admin/products/{product_id}")
def admin_delete_product(product_id: int, admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        conn.execute("UPDATE products SET is_active = 0 WHERE id = ?", (product_id,))
        conn.commit()
        return {"message": "Product deleted."}
    finally:
        conn.close()


@app.get("/api/images/{img_id}")
def serve_uploaded_image(img_id: str):
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT content_type, data FROM uploaded_images WHERE id = ?", (img_id,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Image not found.")
        return Response(
            content=bytes(row["data"]),
            media_type=row["content_type"],
            headers={"Cache-Control": "public, max-age=31536000"},
        )
    finally:
        conn.close()


@app.post("/api/admin/upload-image")
def admin_upload_image(payload: dict, admin: dict = Depends(get_current_admin)):
    filename_raw = payload.get("filename", "image.jpg")
    data_url = payload.get("data_url", "")
    if "," not in data_url:
        raise HTTPException(status_code=400, detail="Invalid image data.")
    header, b64_part = data_url.split(",", 1)
    ext = Path(filename_raw).suffix.lower() or ".jpg"
    mime_map = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".jfif": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".svg": "image/svg+xml",
        ".avif": "image/avif",
    }
    content_type = mime_map.get(ext)
    if not content_type and header.startswith("data:image/"):
        content_type = header.split(";")[0].replace("data:", "")
    if not content_type:
        raise HTTPException(status_code=400, detail="Unsupported image format.")

    raw_bytes = base64.b64decode(b64_part)
    img_id = f"img_{secrets.token_hex(8)}{ext if ext in mime_map else '.jpg'}"
    now = datetime.now().isoformat(timespec="seconds")
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO uploaded_images (id, content_type, data, created_at) VALUES (?, ?, ?, ?)",
            (img_id, content_type, raw_bytes, now),
        )
        conn.commit()
    finally:
        conn.close()
    return {"image_url": f"/api/images/{img_id}"}


@app.get("/api/admin/orders")
def admin_list_orders(status: str = "", admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        query = "SELECT * FROM orders"
        params = []
        if status and status != "All":
            query += " WHERE order_status = ?"
            params.append(status)
        query += " ORDER BY id DESC"
        rows = conn.execute(query, params).fetchall()
        orders = []
        for r in rows:
            d = dict(r)
            d["items"] = json.loads(d["items_json"])
            orders.append(d)
        return {"orders": orders}
    finally:
        conn.close()


@app.patch("/api/admin/orders/{order_code}/status")
def admin_update_order_status(
    order_code: str, payload: OrderStatusUpdateRequest, admin: dict = Depends(get_current_admin)
):
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM orders WHERE order_code = ?", (order_code.strip().upper(),)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Order not found.")
        now = datetime.now().isoformat(timespec="seconds")
        conn.execute(
            "UPDATE orders SET order_status = ?, updated_at = ? WHERE order_code = ?",
            (payload.order_status, now, order_code.strip().upper()),
        )
        msg = (
            f"Update: Your {SHOP_NAME} order {row['order_code']} is now '{payload.order_status}'."
        )
        log_alert(conn, row["order_code"], "CUSTOMER", row["customer_phone"], "WhatsApp/SMS", msg)
        conn.commit()
        return {"order_code": row["order_code"], "order_status": payload.order_status}
    finally:
        conn.close()


@app.patch("/api/admin/orders/{order_code}/verify")
def admin_verify_order(
    order_code: str, payload: OrderVerifyRequest, admin: dict = Depends(get_current_admin)
):
    conn = get_connection()
    try:
        code = order_code.strip().upper()
        row = conn.execute("SELECT * FROM orders WHERE order_code = ?", (code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Order not found.")

        now = datetime.now().isoformat(timespec="seconds")
        if payload.action == "approve":
            new_pay_status = "PAID" if row["payment_mode"] == "ONLINE" else "COD_CONFIRMED"
            new_order_status = "Approved"
            conn.execute(
                "UPDATE orders SET payment_status = ?, order_status = ?, updated_at = ? WHERE order_code = ?",
                (new_pay_status, new_order_status, now, code),
            )
            msg = f"Verified! Your {SHOP_NAME} order {code} has been Approved."
        else:
            new_pay_status = "REJECTED" if row["payment_mode"] == "ONLINE" else "CANCELLED"
            new_order_status = "Cancelled"
            # Restore stock if order wasn't already cancelled
            if row["order_status"] != "Cancelled":
                for it in json.loads(row["items_json"]):
                    conn.execute(
                        "UPDATE products SET stock = stock + ? WHERE id = ?",
                        (it["quantity"], it["product_id"]),
                    )
            conn.execute(
                "UPDATE orders SET payment_status = ?, order_status = ?, updated_at = ? WHERE order_code = ?",
                (new_pay_status, new_order_status, now, code),
            )
            msg = f"Sorry, your {SHOP_NAME} order {code} could not be verified and was cancelled."

        log_alert(conn, code, "CUSTOMER", row["customer_phone"], "WhatsApp/SMS", msg)
        conn.commit()
        return {
            "order_code": code,
            "payment_status": new_pay_status,
            "order_status": new_order_status,
        }
    finally:
        conn.close()


# -------------------- Admin Coupon Management --------------------

@app.get("/api/admin/coupons")
def admin_list_coupons(admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        rows = conn.execute("SELECT * FROM coupons ORDER BY id DESC").fetchall()
        return {"coupons": [dict(r) for r in rows]}
    finally:
        conn.close()


@app.post("/api/admin/coupons")
def admin_create_coupon(payload: CouponCreateRequest, admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        existing = conn.execute("SELECT id FROM coupons WHERE code = ?", (payload.code,)).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail="Coupon code already exists.")
        now = datetime.now().isoformat(timespec="seconds")
        cur = conn.execute(
            """
            INSERT INTO coupons (code, discount_type, discount_value, min_order, is_approved, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                payload.code,
                payload.discount_type,
                payload.discount_value,
                payload.min_order,
                1 if payload.is_approved else 0,
                now,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM coupons WHERE id = ?", (cur.lastrowid,)).fetchone()
        return {"coupon": dict(row)}
    finally:
        conn.close()


@app.patch("/api/admin/coupons/{coupon_id}/approve")
def admin_approve_coupon(
    coupon_id: int, payload: CouponApproveRequest, admin: dict = Depends(get_current_admin)
):
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM coupons WHERE id = ?", (coupon_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Coupon not found.")
        val = 1 if payload.is_approved else 0
        conn.execute("UPDATE coupons SET is_approved = ? WHERE id = ?", (val, coupon_id))
        conn.commit()
        updated = conn.execute("SELECT * FROM coupons WHERE id = ?", (coupon_id,)).fetchone()
        return {"coupon": dict(updated)}
    finally:
        conn.close()


@app.delete("/api/admin/coupons/{coupon_id}")
def admin_delete_coupon(coupon_id: int, admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        conn.execute("DELETE FROM coupons WHERE id = ?", (coupon_id,))
        conn.commit()
        return {"message": "Coupon deleted."}
    finally:
        conn.close()


# -------------------- Admin Settings & CSV Export --------------------

@app.get("/api/admin/settings")
def admin_get_settings(admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        cfg = get_runtime_settings(conn)
        return {
            "shop_name": cfg["shop_name"],
            "upi_id": cfg["upi_id"],
            "whatsapp_number": cfg["whatsapp_number"],
            "cod_delivery_charge": cfg["cod_delivery_charge"],
        }
    finally:
        conn.close()


@app.put("/api/admin/settings")
def admin_update_settings(payload: StoreSettingsUpdateRequest, admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        pairs = {
            "shop_name": payload.shop_name.strip(),
            "upi_id": payload.upi_id.strip(),
            "whatsapp_number": payload.whatsapp_number.strip(),
            "cod_delivery_charge": str(payload.cod_delivery_charge),
        }
        if payload.new_admin_password and payload.new_admin_password.strip():
            pairs["admin_password"] = payload.new_admin_password.strip()
        for k, v in pairs.items():
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, v),
            )
        conn.commit()
        return {"message": "Store settings updated."}
    finally:
        conn.close()


@app.get("/api/admin/orders/export")
def admin_export_orders_csv(admin: dict = Depends(get_current_admin)):
    import csv
    import io

    conn = get_connection()
    try:
        rows = conn.execute("SELECT * FROM orders ORDER BY id DESC").fetchall()
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "Order ID", "Date", "Customer Name", "Phone", "Address", "Pincode",
            "Items", "Subtotal", "Coupon", "Discount", "Delivery", "Total",
            "Payment Mode", "Payment Status", "UTR/Ref", "Order Status"
        ])
        for r in rows:
            items = json.loads(r["items_json"])
            items_str = "; ".join(f"{it['title']} x {it['quantity']}" for it in items)
            writer.writerow([
                r["order_code"], r["created_at"], r["customer_name"], r["customer_phone"],
                r["shipping_address"], r["pincode"], items_str, r["subtotal"],
                r["coupon_code"], r["discount_amount"], r["delivery_charge"], r["total_amount"],
                r["payment_mode"], r["payment_status"], r["payment_ref"], r["order_status"]
            ])
        return Response(
            content=buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=emperor_era_orders.csv"},
        )
    finally:
        conn.close()


# -------------------- Admin Couple Combos --------------------

@app.get("/api/admin/couple-combos")
def admin_list_couple_combos(admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT * FROM couple_combos WHERE is_active = 1 ORDER BY id DESC"
        ).fetchall()
        return {
            "slots_schema": COUPLE_COMBO_SLOTS,
            "combos": [serialize_couple_combo(conn, r) for r in rows],
        }
    finally:
        conn.close()


@app.post("/api/admin/couple-combos")
def admin_create_couple_combo(
    payload: CoupleComboCreateRequest, admin: dict = Depends(get_current_admin)
):
    valid_keys = {s["key"] for s in COUPLE_COMBO_SLOTS}
    cleaned_slots = {
        k: int(v) for k, v in payload.slots.items() if k in valid_keys and v is not None
    }
    if not cleaned_slots:
        raise HTTPException(
            status_code=400, detail="Please select at least 1 product slot (do not skip all slots)."
        )
    conn = get_connection()
    try:
        now = datetime.now().isoformat(timespec="seconds")
        cur = conn.execute(
            """
            INSERT INTO couple_combos (title, description, discount_percent, slots_json, is_active, created_at)
            VALUES (?, ?, ?, ?, 1, ?)
            """,
            (
                payload.title.strip(),
                payload.description.strip(),
                payload.discount_percent,
                json.dumps(cleaned_slots),
                now,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM couple_combos WHERE id = ?", (cur.lastrowid,)).fetchone()
        return {"combo": serialize_couple_combo(conn, row)}
    finally:
        conn.close()


@app.delete("/api/admin/couple-combos/{combo_id}")
def admin_delete_couple_combo(combo_id: int, admin: dict = Depends(get_current_admin)):
    conn = get_connection()
    try:
        conn.execute("UPDATE couple_combos SET is_active = 0 WHERE id = ?", (combo_id,))
        conn.commit()
        return {"message": "Couple combo deleted."}
    finally:
        conn.close()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=False)
