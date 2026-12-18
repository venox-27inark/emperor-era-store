import os
import tempfile
from pathlib import Path

# Use an isolated temporary SQLite DB for tests
TEST_DB = Path(tempfile.gettempdir()) / "desibazaar_test.db"
if TEST_DB.exists():
    TEST_DB.unlink()
os.environ["DB_PATH"] = str(TEST_DB)

from fastapi.testclient import TestClient
from app import app
from database import init_db

init_db()
client = TestClient(app)


def test_public_products_no_login():
    res = client.get("/api/products")
    assert res.status_code == 200
    data = res.json()
    assert len(data["products"]) >= 6
    # Verify Out-of-Stock demo product exists
    oos = [p for p in data["products"] if p["stock"] == 0]
    assert len(oos) >= 1
    assert oos[0]["in_stock"] is False


def test_otp_cart_checkout_admin_invoice_flow():
    # 1. Phone + OTP Login
    send_res = client.post("/api/auth/send-otp", json={"phone": "9876543210"})
    assert send_res.status_code == 200
    otp = send_res.json()["demo_otp"]

    verify_res = client.post("/api/auth/verify-otp", json={"phone": "9876543210", "otp": otp})
    assert verify_res.status_code == 200
    token = verify_res.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Pick an in-stock product & add to cart
    products = client.get("/api/products").json()["products"]
    in_stock_prod = next(p for p in products if p["stock"] >= 3)
    initial_stock = in_stock_prod["stock"]

    add_res = client.post(
        "/api/cart/add",
        json={"product_id": in_stock_prod["id"], "quantity": 2},
        headers=headers,
    )
    assert add_res.status_code == 200
    assert add_res.json()["total_items"] == 2

    # 3. Place COD order with new address (should add ₹49 delivery charge)
    order_res = client.post(
        "/api/orders",
        json={
            "address": {
                "full_name": "Amit Kumar",
                "phone": "9876543210",
                "house_street": "12 MG Road",
                "landmark": "Near Metro",
                "city": "Pune",
                "state": "Maharashtra",
                "pincode": "411001",
            },
            "payment_mode": "COD",
        },
        headers=headers,
    )
    assert order_res.status_code == 200
    order = order_res.json()["order"]
    assert order["order_code"].startswith("ORD-")
    assert order["delivery_charge"] == 49.0
    assert order["order_status"] == "Awaiting Verification"

    # Verify stock deducted
    updated_prod = client.get(f"/api/products/{in_stock_prod['id']}").json()
    assert updated_prod["stock"] == initial_stock - 2

    # Verify address was saved for next time
    me_res = client.get("/api/auth/me", headers=headers).json()
    assert len(me_res["addresses"]) == 1
    saved_addr_id = me_res["addresses"][0]["id"]

    # 4. Place Online order using saved address (requires UTR ref, FREE delivery, starts Awaiting Verification)
    client.post(
        "/api/cart/add",
        json={"product_id": in_stock_prod["id"], "quantity": 1},
        headers=headers,
    )
    online_res = client.post(
        "/api/orders",
        json={
            "address_id": saved_addr_id,
            "payment_mode": "ONLINE",
            "payment_ref": "435128901234",
        },
        headers=headers,
    )
    assert online_res.status_code == 200
    online_order = online_res.json()["order"]
    assert online_order["delivery_charge"] == 0.0
    assert online_order["payment_status"] == "VERIFYING"
    assert online_order["order_status"] == "Awaiting Verification"

    # 5. Admin Login, Verify & Accept Order, then Status Update
    admin_login = client.post("/api/admin/login", json={"username": "admin", "password": "admin123"})
    assert admin_login.status_code == 200
    admin_headers = {"X-Admin-Token": admin_login.json()["token"]}

    verify_order_res = client.patch(
        f"/api/admin/orders/{online_order['order_code']}/verify",
        json={"action": "approve"},
        headers=admin_headers,
    )
    assert verify_order_res.status_code == 200
    assert verify_order_res.json()["payment_status"] == "PAID"
    assert verify_order_res.json()["order_status"] == "Approved"

    patch_res = client.patch(
        f"/api/admin/orders/{order['order_code']}/status",
        json={"order_status": "Shipped"},
        headers=admin_headers,
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["order_status"] == "Shipped"

    # 6. Customer tracks order & sees updated status
    track_res = client.get(f"/api/orders/track/{order['order_code']}")
    assert track_res.status_code == 200
    assert track_res.json()["order"]["order_status"] == "Shipped"

    # 7. Invoice HTML renders cleanly
    inv_res = client.get(f"/invoice/{order['order_code']}")
    assert inv_res.status_code == 200
    assert order["order_code"] in inv_res.text
    assert "Amit Kumar" in inv_res.text
