from typing import Optional
from pydantic import BaseModel, Field, field_validator
import re


class SendOtpRequest(BaseModel):
    phone: str

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        digits = re.sub(r"\D", "", v)
        if len(digits) == 12 and digits.startswith("91"):
            digits = digits[2:]
        if not re.fullmatch(r"[6-9]\d{9}", digits):
            raise ValueError("Please enter a valid 10-digit Indian mobile number.")
        return digits


class VerifyOtpRequest(BaseModel):
    phone: str
    otp: str

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        digits = re.sub(r"\D", "", v)
        if len(digits) == 12 and digits.startswith("91"):
            digits = digits[2:]
        if not re.fullmatch(r"[6-9]\d{9}", digits):
            raise ValueError("Invalid 10-digit mobile number.")
        return digits

    @field_validator("otp")
    @classmethod
    def validate_otp(cls, v: str) -> str:
        cleaned = v.strip()
        if not re.fullmatch(r"\d{6}", cleaned):
            raise ValueError("OTP must be 6 digits.")
        return cleaned


class CartAddRequest(BaseModel):
    product_id: int
    quantity: int = Field(default=1, ge=1, le=50)
    selected_size: str = Field(default="", max_length=20)


class CartUpdateRequest(BaseModel):
    product_id: int
    quantity: int = Field(ge=0, le=50)
    selected_size: str = Field(default="", max_length=20)


class AddressRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    phone: str
    house_street: str = Field(min_length=4, max_length=250)
    landmark: str = Field(default="", max_length=150)
    city: str = Field(min_length=2, max_length=80)
    state: str = Field(min_length=2, max_length=80)
    pincode: str

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        digits = re.sub(r"\D", "", v)
        if len(digits) == 12 and digits.startswith("91"):
            digits = digits[2:]
        if not re.fullmatch(r"[6-9]\d{9}", digits):
            raise ValueError("Please enter a valid 10-digit mobile number.")
        return digits

    @field_validator("pincode")
    @classmethod
    def validate_pincode(cls, v: str) -> str:
        cleaned = re.sub(r"\D", "", v)
        if not re.fullmatch(r"[1-9]\d{5}", cleaned):
            raise ValueError("Please enter a valid 6-digit pincode.")
        return cleaned


class PlaceOrderRequest(BaseModel):
    address_id: Optional[int] = None
    address: Optional[AddressRequest] = None
    payment_mode: str  # "ONLINE" or "COD"
    payment_method_detail: Optional[str] = ""  # e.g., "UPI (GPay)", "Card"
    payment_ref: Optional[str] = ""
    coupon_code: Optional[str] = ""

    @field_validator("payment_mode")
    @classmethod
    def validate_payment_mode(cls, v: str) -> str:
        mode = v.strip().upper()
        if mode not in {"ONLINE", "COD"}:
            raise ValueError("payment_mode must be ONLINE or COD.")
        return mode


class AdminLoginRequest(BaseModel):
    username: str
    password: str


class ProductUpsertRequest(BaseModel):
    title: str = Field(min_length=2, max_length=150)
    category: str = Field(default="General", min_length=2, max_length=60)
    subcategory: str = Field(default="", max_length=60)
    description: str = Field(default="", max_length=1000)
    price: float = Field(gt=0)
    discount_percent: float = Field(default=0, ge=0, le=95)
    stock: int = Field(default=0, ge=0)
    image_url: str = Field(default="")
    images: list[str] = Field(default_factory=list)
    sizes: list[str] = Field(default_factory=list)
    combo_slot: str = Field(default="", max_length=40)


class OrderStatusUpdateRequest(BaseModel):
    order_status: str

    @field_validator("order_status")
    @classmethod
    def validate_status(cls, v: str) -> str:
        allowed = {
            "Awaiting Verification",
            "Pending",
            "Approved",
            "Packed",
            "Shipped",
            "Delivered",
            "Cancelled",
        }
        val = v.strip()
        if val not in allowed:
            raise ValueError(f"Status must be one of: {', '.join(sorted(allowed))}")
        return val


class OrderVerifyRequest(BaseModel):
    action: str  # "approve" or "reject"

    @field_validator("action")
    @classmethod
    def validate_action(cls, v: str) -> str:
        act = v.strip().lower()
        if act not in {"approve", "reject"}:
            raise ValueError("action must be approve or reject.")
        return act


class CouponCreateRequest(BaseModel):
    code: str = Field(min_length=2, max_length=30)
    discount_type: str = Field(default="PERCENT")  # PERCENT or FLAT
    discount_value: float = Field(gt=0)
    min_order: float = Field(default=0, ge=0)
    is_approved: bool = Field(default=True)

    @field_validator("code")
    @classmethod
    def clean_code(cls, v: str) -> str:
        cleaned = re.sub(r"[^A-Za-z0-9_-]", "", v.strip().upper())
        if len(cleaned) < 2:
            raise ValueError("Coupon code must be at least 2 alphanumeric characters.")
        return cleaned

    @field_validator("discount_type")
    @classmethod
    def validate_type(cls, v: str) -> str:
        t = v.strip().upper()
        if t not in {"PERCENT", "FLAT"}:
            raise ValueError("discount_type must be PERCENT or FLAT.")
        return t


class CouponApplyRequest(BaseModel):
    code: str
    subtotal: float = Field(ge=0)


class CouponApproveRequest(BaseModel):
    is_approved: bool


class StoreSettingsUpdateRequest(BaseModel):
    shop_name: str = Field(min_length=2, max_length=80)
    upi_id: str = Field(min_length=3, max_length=80)
    whatsapp_number: str = Field(default="", max_length=15)
    cod_delivery_charge: float = Field(ge=0, le=500)
    new_admin_password: Optional[str] = Field(default="", max_length=60)


class CoupleComboCreateRequest(BaseModel):
    title: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    discount_percent: float = Field(default=0, ge=0, le=80)
    slots: dict[str, Optional[int]] = Field(default_factory=dict)
