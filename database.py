import os
import sqlite3
from pathlib import Path
from datetime import datetime

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("DB_PATH", str(BASE_DIR / "ecommerce.db")))


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    conn = get_connection()
    cur = conn.cursor()

    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone TEXT UNIQUE NOT NULL,
            name TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS otp_codes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone TEXT NOT NULL,
            otp TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            verified INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS user_sessions (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            phone TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS admin_sessions (
            token TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'General',
            subcategory TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            price REAL NOT NULL,
            discount_percent REAL NOT NULL DEFAULT 0,
            stock INTEGER NOT NULL DEFAULT 0,
            image_url TEXT NOT NULL DEFAULT '',
            images_json TEXT NOT NULL DEFAULT '[]',
            sizes_json TEXT NOT NULL DEFAULT '[]',
            combo_slot TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS addresses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            full_name TEXT NOT NULL,
            phone TEXT NOT NULL,
            house_street TEXT NOT NULL,
            landmark TEXT DEFAULT '',
            city TEXT NOT NULL,
            state TEXT NOT NULL,
            pincode TEXT NOT NULL,
            is_default INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS cart_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            product_id INTEGER NOT NULL,
            selected_size TEXT NOT NULL DEFAULT '',
            quantity INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL,
            UNIQUE(user_id, product_id, selected_size),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_code TEXT UNIQUE NOT NULL,
            user_id INTEGER NOT NULL,
            customer_name TEXT NOT NULL,
            customer_phone TEXT NOT NULL,
            shipping_address TEXT NOT NULL,
            pincode TEXT NOT NULL,
            items_json TEXT NOT NULL,
            subtotal REAL NOT NULL,
            coupon_code TEXT DEFAULT '',
            discount_amount REAL NOT NULL DEFAULT 0,
            delivery_charge REAL NOT NULL DEFAULT 0,
            total_amount REAL NOT NULL,
            payment_mode TEXT NOT NULL,
            payment_status TEXT NOT NULL DEFAULT 'PENDING',
            payment_ref TEXT DEFAULT '',
            order_status TEXT NOT NULL DEFAULT 'Pending',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS alert_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_code TEXT NOT NULL,
            recipient_type TEXT NOT NULL,
            recipient_phone TEXT NOT NULL,
            channel TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS coupons (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT UNIQUE NOT NULL,
            discount_type TEXT NOT NULL DEFAULT 'PERCENT',
            discount_value REAL NOT NULL,
            min_order REAL NOT NULL DEFAULT 0,
            is_approved INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS couple_combos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            discount_percent REAL NOT NULL DEFAULT 0,
            slots_json TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS uploaded_images (
            id TEXT PRIMARY KEY,
            content_type TEXT NOT NULL,
            data BLOB NOT NULL,
            created_at TEXT NOT NULL
        );
        """
    )

    # Safe migration for existing DBs
    cols = {r[1] for r in cur.execute("PRAGMA table_info(products)").fetchall()}
    if "images_json" not in cols:
        cur.execute("ALTER TABLE products ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'")
    if "sizes_json" not in cols:
        cur.execute("ALTER TABLE products ADD COLUMN sizes_json TEXT NOT NULL DEFAULT '[]'")
    if "combo_slot" not in cols:
        cur.execute("ALTER TABLE products ADD COLUMN combo_slot TEXT NOT NULL DEFAULT ''")
    if "subcategory" not in cols:
        cur.execute("ALTER TABLE products ADD COLUMN subcategory TEXT NOT NULL DEFAULT ''")
    cart_cols = {r[1] for r in cur.execute("PRAGMA table_info(cart_items)").fetchall()}
    if "selected_size" not in cart_cols:
        cur.execute("ALTER TABLE cart_items ADD COLUMN selected_size TEXT NOT NULL DEFAULT ''")
    order_cols = {r[1] for r in cur.execute("PRAGMA table_info(orders)").fetchall()}
    if "coupon_code" not in order_cols:
        cur.execute("ALTER TABLE orders ADD COLUMN coupon_code TEXT DEFAULT ''")
    if "discount_amount" not in order_cols:
        cur.execute("ALTER TABLE orders ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0")

    # Seed demo products if empty
    count = cur.execute("SELECT COUNT(*) FROM products").fetchone()[0]
    if count == 0:
        now = datetime.now().isoformat(timespec="seconds")
        demo_products = [
            (
                "Boat BassHeads Wireless Earbuds",
                "Electronics",
                "",
                "Deep bass Bluetooth 5.3 earbuds with 30-hour playback, fast Type-C charging, and IPX5 splash resistance.",
                1999.0,
                35.0,
                18,
                "/static/images/earbuds.svg",
                "",
                1,
                now,
            ),
            (
                "Classic Men's Cotton Kurta Set",
                "Men's Clothing",
                "Kurta Sets",
                "Breathable pure cotton festive kurta with comfortable pajama. Ideal for daily and festive wear.",
                1499.0,
                20.0,
                12,
                "/static/images/kurta.svg",
                "male_top",
                1,
                now,
            ),
            (
                "Women's Festive Embroidered Kurti",
                "Women's Clothing",
                "Tops & Tunics",
                "Soft rayon A-line ethnic kurti with delicate embroidery and matching dupatta.",
                1699.0,
                25.0,
                14,
                "/static/images/women_kurti.svg",
                "women_dress",
                1,
                now,
            ),
            (
                "Polarized UV400 Aviator Sunglasses",
                "Accessories",
                "Sunglasses & Specs",
                "Lightweight metal frame polarized sunglasses with hard protective case and microfiber cloth.",
                999.0,
                30.0,
                20,
                "/static/images/sunglasses.svg",
                "",
                1,
                now,
            ),
            (
                "Stainless Steel Insulated Flask (1L)",
                "Home & Kitchen",
                "",
                "Double-wall vacuum insulated bottle keeps water cold for 24 hrs or tea hot for 12 hrs.",
                899.0,
                15.0,
                25,
                "/static/images/flask.svg",
                "",
                1,
                now,
            ),
            (
                "Smart Fitness Band Pro",
                "Electronics",
                "",
                "AMOLED display, heart-rate & SpO2 monitor, step counter, and WhatsApp/call alerts on your wrist.",
                2499.0,
                25.0,
                6,
                "/static/images/watch.svg",
                "",
                1,
                now,
            ),
            (
                "Leatherette Laptop Backpack (15.6 inch)",
                "Accessories",
                "",
                "Water-resistant padded laptop backpack with USB charging port and anti-theft back pocket.",
                1799.0,
                30.0,
                0,  # Intentionally 0 to demonstrate "Out of Stock" badge!
                "/static/images/backpack.svg",
                "",
                1,
                now,
            ),
        ]
        cur.executemany(
            """
            INSERT INTO products (
                title, category, subcategory, description, price, discount_percent, stock, image_url, combo_slot, is_active, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            demo_products,
        )

    # Backfill subcategory & combo_slot on seeded demo products if blank
    cur.execute(
        "UPDATE products SET subcategory = 'Kurta Sets', combo_slot = 'male_top' WHERE title = ? AND subcategory = ''",
        ("Classic Men's Cotton Kurta Set",),
    )
    cur.execute(
        "UPDATE products SET subcategory = 'Tops & Tunics', combo_slot = 'women_dress' WHERE title = ? AND subcategory = ''",
        ("Women's Festive Embroidered Kurti",),
    )
    cur.execute(
        "UPDATE products SET subcategory = 'Sunglasses & Specs' WHERE title = ? AND subcategory = ''",
        ("Polarized UV400 Aviator Sunglasses",),
    )

    coupon_count = cur.execute("SELECT COUNT(*) FROM coupons").fetchone()[0]
    if coupon_count == 0:
        now = datetime.now().isoformat(timespec="seconds")
        cur.execute(
            """
            INSERT INTO coupons (code, discount_type, discount_value, min_order, is_approved, created_at)
            VALUES ('EMPEROR10', 'PERCENT', 10.0, 299.0, 1, ?)
            """,
            (now,),
        )

    conn.commit()
    conn.close()
