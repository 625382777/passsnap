"""App Store Connect configurator, $1.99 IAP manager, and staggered submitter
for PassSnap: Passport & ID Photo (com.luckstone.passsnap).

Usage:
  python store-assets/asc_publish.py --status
  python store-assets/asc_publish.py --configure
  python store-assets/asc_publish.py --upload-build-only
  python store-assets/asc_publish.py --submit-only
"""

import argparse
import hashlib
import http.client
import json
import pathlib
import subprocess
import time
import urllib.error
import urllib.request

import jwt

ISSUER_ID = "dbdf1261-06d5-45bf-83bd-c7d8e3f28147"
KEY_ID = "3UDPNPL2B8"
KEY_PATH = pathlib.Path(r"D:\IOS\AuthKey_3UDPNPL2B8.p8")
BASE_URL = "https://api.appstoreconnect.apple.com"

BUNDLE_ID = "com.luckstone.passsnap"
PRO_PRODUCT_ID = "com.luckstone.passsnap.pro"
OPAL_RUSH_VER_ID = "c21135cc-dab4-4064-802b-11e2b35ac687"
ASSET_ROOT = pathlib.Path(__file__).resolve().parent / "app-store"
IPHONE_DIR = ASSET_ROOT / "1_拖进_带灵动岛的iPhone(中等显示屏)"
IPAD_DIR = ASSET_ROOT / "2_拖进_iPad_13英寸显示屏"
IAP_SHOT = ASSET_ROOT / "iap-pro-review.png"

ALLOWED_LOCALES = {"en-US", "zh-Hans", "zh-Hant"}
SUPPORT_URL = "https://625382777.github.io/passsnap/"
MARKETING_URL = "https://625382777.github.io/passsnap/"
PRIVACY_URL = "https://625382777.github.io/passsnap/privacy-policy.html"
COPYRIGHT = "2026 LuckStone Interactive"

EU_TERRITORIES = {
    "AUT", "BEL", "BGR", "CYP", "CZE", "DEU", "DNK", "ESP", "EST",
    "FIN", "FRA", "GRC", "HRV", "HUN", "IRL", "ITA", "LTU", "LUX",
    "LVA", "MLT", "NLD", "POL", "PRT", "ROU", "SVK", "SVN", "SWE",
}

APP_INFO_LOCS = {
    "en-US": {
        "name": "Passport & ID Photo - PassSnap",
        "subtitle": "2x2 Visa Size, Cutout & 4x6",
        "privacyPolicyUrl": PRIVACY_URL,
    },
    "zh-Hans": {
        "name": "证件照与护照签证寸照制作 - PassSnap",
        "subtitle": "一寸二寸抠图换底色与6寸冲印排版",
        "privacyPolicyUrl": PRIVACY_URL,
    },
    "zh-Hant": {
        "name": "證件照與護照簽證大頭照製作 - PassSnap",
        "subtitle": "兩吋去背換底色與4x6超商沖印排版",
        "privacyPolicyUrl": PRIVACY_URL,
    },
}

VER_LOCS = {
    "en-US": {
        "keywords": "passport,photo,visa,id,2x2,4x6,print,ds160,background,remover,cutout,crop,size,35x45",
        "promotionalText": (
            "Save $15 on pharmacy photo fees. Frame 35+ official passport & visa sizes, "
            "cut out backgrounds with Apple Vision, and tile 300-DPI 4x6 print sheets — 100% offline."
        ),
        "description": """Create biometric-ready passport, visa, and ID photos at home in 30 seconds — 100% offline on your iPhone and iPad. Your portraits never leave your device.

KEY FEATURES (FREE FOREVER)
• 35+ Official Country Specs: US Passport/Visa (2×2 in / 51×51 mm), Japan Passport/Residence Card (35×45 & 30×40 mm), China Passport/ID (33×48 mm), Taiwan (35×45 mm), Hong Kong SAR (40×50 mm), UK, Schengen EU, Canada, Australia, Korea, Singapore, India & custom millimeters.
• On-Device Apple Vision Cutout & Biometric Guide: Align crown-to-chin height and eye level inside the live oval guide, remove cluttered room backgrounds cleanly onto Pure White, and export unwatermarked single ID photos free.
• 5-Point Compliance Check: Verify 300+ DPI resolution, head proportion, centering, lighting symmetry, and backdrop suitability before submitting.

OPTIONAL PASSSNAP STUDIO PRO ($1.99 ONE-TIME PURCHASE)
Save $15 compared to a single $16.99 retail photo print, with zero recurring subscriptions:
• 300-DPI Multi-Photo Print Sheets: Tile 2 to 15 photos cleanly onto 4×6" (10×15 cm), Japan L-Size (89×127 mm), 5×7", or A4 sheets with scissor trim marks for low-cost pharmacy or convenience-store printing.
• Full Official Backdrops & Custom Color: Passport Blue, Sky Blue, Official Red, UK/EU Light Grey, Off-White Cream, plus any custom hex tint.
• Exact e-Visa KB Compressor: Precision binary-search JPEG encoder for DS-160 (under 240 KB), under 100 KB, and under 50 KB portals.
• Unlimited Family Vault: Save unlimited personal and family portrait profiles locally to re-crop for any country later.

Disclaimer: PassSnap crops and formats user portrait photos strictly to published sizing rules; final photo acceptance rests with the issuing authority.""",
    },
    "zh-Hans": {
        "keywords": "护照照片,签证照,证件照,一寸,二寸,抠图换底,6寸排版,美签,日签,在留卡,DS160,证件照制作",
        "promotionalText": "纯本地离线不传图！内置 35+ 国家护照/签证尺寸、Apple Vision 智能抠图换纯白/蓝/红底、300 DPI 6寸相纸排版与 DS-160 精确 KB 压缩。",
        "description": """足不出户 30 秒自制符合官方规范的护照、签证与各类考试证件照。全程 100% 在手机本地运行，照片绝不上传任何服务器。

核心免费功能
• 35+ 国家地区官方尺寸：内置美国护照/美签 DS-160 (51×51mm)、日本护照与在留卡 (35×45 / 30×40mm)、中国护照与港澳通行证 (33×48mm)、标准一寸/二寸、台湾 2 寸、香港特区护照 (40×50mm)、英国申根欧盟、加拿大、澳洲及任意自定义毫米宽高。
• 本地智能抠图与生物线居中：配合头顶与眼线实时辅助框，一键智能识别人像并替换为纯白底，免费导出无水印单张高清证件照。
• 5 项合规质检：实时检测 300 DPI 清晰度、头部占比、水平居中、光线均匀度与底色匹配。

可选升级 PassSnap Studio Pro（$1.99 一次性买断，无订阅）
• 300 DPI 多图冲印排版：自动排满 6 寸（4×6 英寸）、日本 L 判 (89×127mm)、5×7 与 A4 相纸，附裁剪角标，便利店几块钱印一整版。
• 全套官方证件底色：证件蓝、天蓝、证件红、欧标浅灰、米白及自定义色号。
• DS-160 / 电子签证精确字节压缩：精准控档至 240 KB 以内、100 KB 以内或 50 KB 以内，网申一次通过。
• 无限家庭底片库：本地保存家人与本人底片档案，日后换办任意国家签证直接套用无需重拍。""",
    },
    "zh-Hant": {
        "keywords": "護照照片,簽證照,證件照,兩吋,一吋,去背換底,4x6排版,美簽,日本簽證,台胞證,DS160,大頭照",
        "promotionalText": "100% 離線不傳雲端！支援台灣2吋、日本在留卡、美簽 DS-160、Apple Vision 智慧去背與 4×6 超商 300 DPI 多張排版列印。",
        "description": """在家 30 秒輕鬆完成符合多國規範的護照、簽證與證照大頭照。所有運算 100% 於本機離線處理，絕不上傳任何個人照片。

免費核心功能
• 35+ 國家官方規格庫：涵蓋台灣護照/身分證/台胞證 (35×45mm)、美簽 DS-160 (2×2吋)、日本護照與在留卡 (35×45 / 30×40mm)、香港特區護照 (40×50mm)、英國/歐盟申根、加拿大、澳洲及自訂公釐尺寸。
• 本機神經網路智慧去背與對位標尺：內建頭長比例與雙眼參考線，支援一鍵智慧置中與純白去背，免費匯出無浮水印高畫質單張照片。
• 5 項即時合規檢測：自動把關解析度、頭長比例、置中留白、面部採光與底色規範。

選購升級 PassSnap Studio Pro（$1.99 一次性買斷，絕無訂閱）
• 300 DPI 超商多圖沖印排版：支援 4×6 吋、日本 L 判 (89×127mm)、5×7 與 A4 版面含裁切線，超商列印一張只要銅板價。
• 全套官方背景色與自訂色碼：證件藍、天藍、證件紅、歐規淺灰、米白底與任選色碼。
• 線上申辦精準壓縮器：針對 DS-160 (240 KB 以內) 與各國官網限制精準壓縮至 100 KB / 50 KB 以內。
• 親友無限底片庫：離線儲存親友大頭照設定，下次更換簽證規格直接套用即可匯出。""",
    },
}

IAP_LOCS = {
    "en-US": {
        "name": "PassSnap Studio Pro",
        "description": "4x6 300-DPI sheets, colored backdrops & DS-160 KB",
    },
    "zh-Hans": {
        "name": "PassSnap 证件照 Pro",
        "description": "解锁6寸冲印排版、全套官方底色、KB精确压缩与无限底片库",
    },
    "zh-Hant": {
        "name": "PassSnap 證件照 Pro",
        "description": "解鎖4x6超商排版、全套底色、KB精準壓縮與無限親友檔案庫",
    },
}

REVIEW_NOTES = """Hello App Review Team,

Thank you for reviewing PassSnap: Passport & ID Photo (v1.0.0) by LuckStone Interactive.

1. Purpose & Privacy:
PassSnap is a 100% offline passport, visa, and ID photo formatting utility (ages 4+). It strictly crops, removes/replaces backgrounds, and tiles genuine user portrait photos to published official dimensions. It NEVER generates any ID card templates, government seals, or documents, requires zero sign-in, and never uploads photos to any server.

2. Free vs. Paid Utility Testing:
- On launch, the Studio loads an interactive sample portrait immediately (and also supports picking from Photo Library or taking a photo with Camera).
- Tap any country preset under the Specs tab (e.g., US 2x2, Japan 35x45mm, UK, EU, Canada) to auto-frame with live biometric guides and inspect the 5-point compliance check.
- Free users can remove clutter onto Pure White backdrop and tap "Save Single ID Photo (Free)" to export an unwatermarked full-resolution ID photo.

3. In-App Purchase Testing Guide (com.luckstone.passsnap.pro - $1.99 One-Time Non-Consumable):
- Tap the gold "✨ Pro" pill at top-right (or select Passport Blue / Official Red backdrop, tap the "DS-160 / e-Visa" KB button, tap "Export 300-DPI Print Sheet (Pro)" in the 4x6 Print tab, or save a 2nd Vault profile) to open the StoreKit 2 paywall.
- Complete sandbox purchase ("Unlock Pro Forever") or tap "Restore Purchases" to verify unlocking 300-DPI 4x6/L-Size/A4 sheet exports, official color backdrops, exact KB compression, and unlimited saved Vault profiles.

Thank you!"""

for _loc, _attrs in APP_INFO_LOCS.items():
    assert len(_attrs["name"]) <= 30 and len(_attrs["subtitle"]) <= 30, _loc
for _loc, _attrs in VER_LOCS.items():
    assert len(_attrs["keywords"]) <= 100 and len(_attrs["promotionalText"]) <= 170, _loc
for _loc, _attrs in IAP_LOCS.items():
    assert len(_attrs["name"]) <= 30 and len(_attrs["description"]) <= 55, _loc


def make_token() -> str:
    now = int(time.time())
    private_key = KEY_PATH.read_text(encoding="utf-8")
    token = jwt.encode(
        {"iss": ISSUER_ID, "iat": now - 60, "exp": now + 900, "aud": "appstoreconnect-v1"},
        private_key,
        algorithm="ES256",
        headers={"kid": KEY_ID, "typ": "JWT"},
    )
    return token.decode("utf-8") if isinstance(token, bytes) else token


def asc_req(method: str, path: str, token: str, body: dict | None = None, allow_codes: tuple[int, ...] = ()) -> tuple[int, dict]:
    url = path if path.startswith("http") else f"{BASE_URL}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    for attempt in range(3):
        req = urllib.request.Request(
            url,
            data=data,
            method=method,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, (json.loads(raw) if raw else {})
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")
            if exc.code in allow_codes:
                try:
                    return exc.code, json.loads(err_body)
                except Exception:
                    return exc.code, {"raw": err_body}
            if exc.code >= 500 and attempt < 2:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise RuntimeError(f"HTTP {exc.code} on {method} {url}: {err_body}") from exc
        except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException):
            if attempt < 2:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise
    raise RuntimeError(f"Exhausted retries on {method} {url}")


def find_app_and_version(token: str) -> tuple[dict, dict]:
    _, apps = asc_req("GET", f"/v1/apps?filter[bundleId]={BUNDLE_ID}", token)
    if not apps.get("data"):
        raise SystemExit(f"APP_NOT_FOUND: Create App '{BUNDLE_ID}' in App Store Connect first.")
    app = apps["data"][0]
    _, vers = asc_req("GET", f"/v1/apps/{app['id']}/appStoreVersions?filter[platform]=IOS&limit=10", token)
    return app, vers["data"][0]


def upload_screenshots(token: str, vloc_id: str, display_type: str, folder: pathlib.Path) -> None:
    pngs = sorted(folder.glob("*.png"))
    assert len(pngs) == 5, f"Expected 5 PNGs in {folder}"
    _, sets = asc_req("GET", f"/v1/appStoreVersionLocalizations/{vloc_id}/appScreenshotSets?include=appScreenshots", token)
    sset_id = None
    existing_shots = []
    for ss in sets.get("data", []):
        if ss["attributes"].get("screenshotDisplayType") == display_type:
            sset_id = ss["id"]
            ids = {x["id"] for x in ss.get("relationships", {}).get("appScreenshots", {}).get("data", [])}
            existing_shots = [i for i in sets.get("included", []) if i.get("type") == "appScreenshots" and i["id"] in ids]
            break
    if not sset_id:
        _, created = asc_req(
            "POST",
            "/v1/appScreenshotSets",
            token,
            {
                "data": {
                    "type": "appScreenshotSets",
                    "attributes": {"screenshotDisplayType": display_type},
                    "relationships": {"appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations", "id": vloc_id}}},
                }
            },
        )
        sset_id = created["data"]["id"]
    if len([s for s in existing_shots if (s.get("attributes", {}).get("assetDeliveryState") or {}).get("state") == "COMPLETE"]) == 5:
        print(f"Screenshot set {display_type} already complete")
        return
    for s in existing_shots:
        asc_req("DELETE", f"/v1/appScreenshots/{s['id']}", token, allow_codes=(404,))
    for png in pngs:
        raw = png.read_bytes()
        md5_hex = hashlib.md5(raw).hexdigest()
        _, res = asc_req(
            "POST",
            "/v1/appScreenshots",
            token,
            {
                "data": {
                    "type": "appScreenshots",
                    "attributes": {"fileName": png.name, "fileSize": len(raw)},
                    "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": sset_id}}},
                }
            },
        )
        sid = res["data"]["id"]
        for op in res["data"]["attributes"]["uploadOperations"]:
            chunk = raw[op["offset"] : op["offset"] + op["length"]]
            headers = {h["name"]: h["value"] for h in op["requestHeaders"]}
            with urllib.request.urlopen(urllib.request.Request(op["url"], data=chunk, method=op["method"], headers=headers), timeout=60) as r:
                assert r.status in (200, 201, 204)
        asc_req("PATCH", f"/v1/appScreenshots/{sid}", token, {"data": {"type": "appScreenshots", "id": sid, "attributes": {"uploaded": True, "sourceFileChecksum": md5_hex}}})
        print(f"Uploaded {display_type}: {png.name}")


def configure_iap(token: str, app_id: str, exclude_eu: bool = False) -> str:
    _, existing = asc_req("GET", f"/v1/apps/{app_id}/inAppPurchasesV2?filter[productId]={PRO_PRODUCT_ID}", token)
    if existing.get("data"):
        iap_id = existing["data"][0]["id"]
    else:
        _, created = asc_req(
            "POST",
            "/v2/inAppPurchases",
            token,
            {
                "data": {
                    "type": "inAppPurchases",
                    "attributes": {
                        "name": "PassSnap Studio Pro",
                        "productId": PRO_PRODUCT_ID,
                        "inAppPurchaseType": "NON_CONSUMABLE",
                        "familySharable": True,
                        "reviewNote": "Tap '✨ Pro' at top-right (or choose Passport Blue / 4x6 Print export / DS-160 KB compressor) to open the StoreKit 2 paywall and purchase or restore.",
                    },
                    "relationships": {"app": {"data": {"type": "apps", "id": app_id}}},
                }
            },
        )
        iap_id = created["data"]["id"]
    print(f"IAP id={iap_id}")

    _, locs = asc_req("GET", f"/v2/inAppPurchases/{iap_id}/inAppPurchaseLocalizations", token)
    by_loc = {x["attributes"]["locale"]: x["id"] for x in locs.get("data", [])}
    for locale, attrs in IAP_LOCS.items():
        if locale in by_loc:
            asc_req("PATCH", f"/v1/inAppPurchaseLocalizations/{by_loc[locale]}", token, {"data": {"type": "inAppPurchaseLocalizations", "id": by_loc[locale], "attributes": attrs}})
        else:
            asc_req("POST", "/v1/inAppPurchaseLocalizations", token, {"data": {"type": "inAppPurchaseLocalizations", "attributes": {"locale": locale, **attrs}, "relationships": {"inAppPurchaseV2": {"data": {"type": "inAppPurchases", "id": iap_id}}}}})

    sc, sched = asc_req("GET", f"/v2/inAppPurchases/{iap_id}/iapPriceSchedule?include=manualPrices", token, allow_codes=(404,))
    if not (sc == 200 and sched.get("data") and sched.get("included")):
        url = f"/v2/inAppPurchases/{iap_id}/pricePoints?filter[territory]=USA&limit=200"
        pp = None
        while url and not pp:
            _, page = asc_req("GET", url, token)
            pp = next((p for p in page.get("data", []) if str(p["attributes"].get("customerPrice")) in ("1.99", "1.990")), None)
            url = (page.get("links") or {}).get("next")
        assert pp, "USA $1.99 price point not found"
        asc_req(
            "POST",
            "/v1/inAppPurchasePriceSchedules",
            token,
            {
                "data": {
                    "type": "inAppPurchasePriceSchedules",
                    "relationships": {
                        "inAppPurchase": {"data": {"type": "inAppPurchases", "id": iap_id}},
                        "baseTerritory": {"data": {"type": "territories", "id": "USA"}},
                        "manualPrices": {"data": [{"type": "inAppPurchasePrices", "id": "${p1}"}]},
                    },
                },
                "included": [
                    {
                        "type": "inAppPurchasePrices",
                        "id": "${p1}",
                        "attributes": {"startDate": None},
                        "relationships": {
                            "inAppPurchaseV2": {"data": {"type": "inAppPurchases", "id": iap_id}},
                            "inAppPurchasePricePoint": {"data": {"type": "inAppPurchasePricePoints", "id": pp["id"]}},
                        },
                    }
                ],
            },
        )
        print("Configured IAP $1.99 price schedule")

    _, terrs = asc_req("GET", "/v1/territories?limit=200", token)
    chosen = [t["id"] for t in terrs["data"] if t["id"] != "CHN" and (not exclude_eu or t["id"] not in EU_TERRITORIES)]
    sc_av, _ = asc_req("GET", f"/v2/inAppPurchases/{iap_id}/inAppPurchaseAvailability", token, allow_codes=(404,))
    if sc_av == 404 or exclude_eu:
        asc_req(
            "POST",
            "/v1/inAppPurchaseAvailabilities",
            token,
            {
                "data": {
                    "type": "inAppPurchaseAvailabilities",
                    "attributes": {"availableInNewTerritories": False},
                    "relationships": {
                        "inAppPurchase": {"data": {"type": "inAppPurchases", "id": iap_id}},
                        "availableTerritories": {"data": [{"type": "territories", "id": tid} for tid in chosen]},
                    },
                }
            },
        )
        print(f"Configured IAP territories ({len(chosen)})")

    sc_sh, ex_sh = asc_req("GET", f"/v2/inAppPurchases/{iap_id}/appStoreReviewScreenshot", token, allow_codes=(404,))
    if not (sc_sh == 200 and ex_sh.get("data") and (ex_sh["data"]["attributes"].get("assetDeliveryState") or {}).get("state") == "COMPLETE"):
        raw = IAP_SHOT.read_bytes()
        md5_hex = hashlib.md5(raw).hexdigest()
        _, res = asc_req(
            "POST",
            "/v1/inAppPurchaseAppStoreReviewScreenshots",
            token,
            {"data": {"type": "inAppPurchaseAppStoreReviewScreenshots", "attributes": {"fileName": IAP_SHOT.name, "fileSize": len(raw)}, "relationships": {"inAppPurchaseV2": {"data": {"type": "inAppPurchases", "id": iap_id}}}}},
        )
        sid = res["data"]["id"]
        for op in res["data"]["attributes"]["uploadOperations"]:
            chunk = raw[op["offset"] : op["offset"] + op["length"]]
            headers = {h["name"]: h["value"] for h in op["requestHeaders"]}
            with urllib.request.urlopen(urllib.request.Request(op["url"], data=chunk, method=op["method"], headers=headers), timeout=60) as r:
                assert r.status in (200, 201, 204)
        asc_req("PATCH", f"/v1/inAppPurchaseAppStoreReviewScreenshots/{sid}", token, {"data": {"type": "inAppPurchaseAppStoreReviewScreenshots", "id": sid, "attributes": {"uploaded": True, "sourceFileChecksum": md5_hex}}})
        print("Uploaded IAP review screenshot")
    return iap_id


def configure_all(token: str) -> tuple[str, str, str]:
    app, ver = find_app_and_version(token)
    app_id, ver_id = app["id"], ver["id"]
    print(f"Configuring App {app_id} | Version {ver_id}")

    asc_req("PATCH", f"/v1/apps/{app_id}", token, {"data": {"type": "apps", "id": app_id, "attributes": {"contentRightsDeclaration": "DOES_NOT_USE_THIRD_PARTY_CONTENT"}}})
    _, ainfos = asc_req("GET", f"/v1/apps/{app_id}/appInfos?include=appInfoLocalizations,ageRatingDeclaration", token)
    ai = next((x for x in ainfos["data"] if x["attributes"].get("appStoreState") != "READY_FOR_SALE"), ainfos["data"][0])
    ai_id = ai["id"]
    asc_req(
        "PATCH",
        f"/v1/appInfos/{ai_id}",
        token,
        {"data": {"type": "appInfos", "id": ai_id, "relationships": {"primaryCategory": {"data": {"type": "appCategories", "id": "PHOTO_AND_VIDEO"}}, "secondaryCategory": {"data": {"type": "appCategories", "id": "UTILITIES"}}}}},
    )

    _, ailocs_resp = asc_req("GET", f"/v1/appInfos/{ai_id}/appInfoLocalizations?limit=50", token)
    ailoc_by_loc = {}
    for l in ailocs_resp.get("data", []):
        loc = l["attributes"].get("locale")
        if loc not in ALLOWED_LOCALES:
            asc_req("DELETE", f"/v1/appInfoLocalizations/{l['id']}", token, allow_codes=(404,))
        else:
            ailoc_by_loc[loc] = l["id"]
    for loc, attrs in APP_INFO_LOCS.items():
        if loc in ailoc_by_loc:
            asc_req("PATCH", f"/v1/appInfoLocalizations/{ailoc_by_loc[loc]}", token, {"data": {"type": "appInfoLocalizations", "id": ailoc_by_loc[loc], "attributes": attrs}})
        else:
            asc_req("POST", "/v1/appInfoLocalizations", token, {"data": {"type": "appInfoLocalizations", "attributes": {"locale": loc, **attrs}, "relationships": {"appInfo": {"data": {"type": "appInfos", "id": ai_id}}}}})

    _, age_resp = asc_req("GET", f"/v1/appInfos/{ai_id}/ageRatingDeclaration", token)
    age_id = age_resp["data"]["id"]
    asc_req(
        "PATCH",
        f"/v1/ageRatingDeclarations/{age_id}",
        token,
        {
            "data": {
                "type": "ageRatingDeclarations",
                "id": age_id,
                "attributes": {
                    "advertising": False, "alcoholTobaccoOrDrugUseOrReferences": "NONE", "contests": "NONE",
                    "datingAndRelationships": False, "gambling": False, "gamblingSimulated": "NONE",
                    "gunsOrOtherWeapons": "NONE", "healthOrWellnessTopics": False, "lootBox": False,
                    "medicalOrTreatmentInformation": "NONE", "messagingAndChat": False, "parentalControls": False,
                    "profanityOrCrudeHumor": "NONE", "ageAssurance": False, "sexualContentGraphicAndNudity": "NONE",
                    "sexualContentOrNudity": "NONE", "sharedLocation": False, "socialMedia": False,
                    "socialMediaAgeRestricted": False, "horrorOrFearThemes": "NONE", "matureOrSuggestiveThemes": "NONE",
                    "unrestrictedWebAccess": False, "userGeneratedContent": False, "violenceCartoonOrFantasy": "NONE",
                    "violenceRealisticProlongedGraphicOrSadistic": "NONE", "violenceRealistic": "NONE",
                    "ageRatingOverrideV2": "NONE", "koreaAgeRatingOverride": "NONE",
                },
            }
        },
    )

    asc_req("PATCH", f"/v1/appStoreVersions/{ver_id}", token, {"data": {"type": "appStoreVersions", "id": ver_id, "attributes": {"versionString": "1.0.0", "copyright": COPYRIGHT, "releaseType": "AFTER_APPROVAL"}}})
    _, vlocs_resp = asc_req("GET", f"/v1/appStoreVersions/{ver_id}/appStoreVersionLocalizations?limit=50", token)
    vloc_by_loc = {}
    for l in vlocs_resp.get("data", []):
        loc = l["attributes"].get("locale")
        if loc not in ALLOWED_LOCALES:
            asc_req("DELETE", f"/v1/appStoreVersionLocalizations/{l['id']}", token, allow_codes=(404,))
        else:
            vloc_by_loc[loc] = l["id"]
    for loc, attrs in VER_LOCS.items():
        full_attrs = {**attrs, "supportUrl": SUPPORT_URL, "marketingUrl": MARKETING_URL}
        if loc in vloc_by_loc:
            asc_req("PATCH", f"/v1/appStoreVersionLocalizations/{vloc_by_loc[loc]}", token, {"data": {"type": "appStoreVersionLocalizations", "id": vloc_by_loc[loc], "attributes": full_attrs}})
        else:
            _, created_vl = asc_req("POST", "/v1/appStoreVersionLocalizations", token, {"data": {"type": "appStoreVersionLocalizations", "attributes": {"locale": loc, **full_attrs}, "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": ver_id}}}}})
            vloc_by_loc[loc] = created_vl["data"]["id"]

    en_vloc_id = vloc_by_loc["en-US"]
    upload_screenshots(token, en_vloc_id, "APP_IPHONE_61", IPHONE_DIR)
    upload_screenshots(token, en_vloc_id, "APP_IPAD_PRO_3GEN_129", IPAD_DIR)

    # Copy review contact from Opal Rush in-memory (NEVER print contact fields)
    _, opal_rd = asc_req("GET", f"/v1/appStoreVersions/{OPAL_RUSH_VER_ID}/appStoreReviewDetail", token)
    src = opal_rd["data"]["attributes"]
    rd_attrs = {"contactFirstName": src["contactFirstName"], "contactLastName": src["contactLastName"], "contactPhone": src["contactPhone"], "contactEmail": src["contactEmail"], "demoAccountRequired": False, "notes": REVIEW_NOTES}
    sc, ex_rd = asc_req("GET", f"/v1/appStoreVersions/{ver_id}/appStoreReviewDetail", token, allow_codes=(404,))
    if sc == 200 and ex_rd.get("data"):
        asc_req("PATCH", f"/v1/appStoreReviewDetails/{ex_rd['data']['id']}", token, {"data": {"type": "appStoreReviewDetails", "id": ex_rd["data"]["id"], "attributes": rd_attrs}})
    else:
        asc_req("POST", "/v1/appStoreReviewDetails", token, {"data": {"type": "appStoreReviewDetails", "attributes": rd_attrs, "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": ver_id}}}}})

    _, pts = asc_req("GET", f"/v1/apps/{app_id}/appPricePoints?filter[territory]=USA&limit=10", token)
    free_pt = next(p for p in pts["data"] if float(p["attributes"]["customerPrice"]) == 0.0)
    asc_req(
        "POST",
        "/v1/appPriceSchedules",
        token,
        {
            "data": {"type": "appPriceSchedules", "relationships": {"app": {"data": {"type": "apps", "id": app_id}}, "baseTerritory": {"data": {"type": "territories", "id": "USA"}}, "manualPrices": {"data": [{"type": "appPrices", "id": "${free}"}]}}},
            "included": [{"type": "appPrices", "id": "${free}", "attributes": {"startDate": None}, "relationships": {"appPricePoint": {"data": {"type": "appPricePoints", "id": free_pt["id"]}}}}],
        },
        allow_codes=(409,),
    )

    _, terrs = asc_req("GET", "/v1/territories?limit=200", token)
    t_ids = [t["id"] for t in terrs["data"]]
    asc_req(
        "POST",
        "/v2/appAvailabilities",
        token,
        {
            "data": {"type": "appAvailabilities", "attributes": {"availableInNewTerritories": False}, "relationships": {"app": {"data": {"type": "apps", "id": app_id}}, "territoryAvailabilities": {"data": [{"type": "territoryAvailabilities", "id": f"${{ta_{t}}}"} for t in t_ids]}}},
            "included": [{"type": "territoryAvailabilities", "id": f"${{ta_{t}}}", "attributes": {"available": t != "CHN", "releaseDate": None, "preOrderEnabled": False}, "relationships": {"territory": {"data": {"type": "territories", "id": t}}}} for t in t_ids],
        },
        allow_codes=(409,),
    )
    iap_id = configure_iap(token, app_id)
    print("CONFIGURE_ALL_COMPLETE")
    return app_id, ver_id, iap_id


def dispatch_cloud_build() -> None:
    proc = subprocess.run(["git", "credential", "fill"], input="protocol=https\nhost=github.com\n\n", text=True, capture_output=True, check=True)
    gh_token = dict(l.split("=", 1) for l in proc.stdout.splitlines() if "=" in l)["password"].strip()
    data = json.dumps({"ref": "main", "inputs": {"upload_to_app_store": True}}).encode("utf-8")
    req = urllib.request.Request(
        "https://api.github.com/repos/625382777/passsnap/actions/workflows/mobile-release.yml/dispatches",
        data=data,
        method="POST",
        headers={"Authorization": f"Bearer {gh_token}", "Accept": "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "LuckStone-Release/1.0"},
    )
    with urllib.request.urlopen(req, timeout=25) as r:
        print("DISPATCH_UPLOAD_HTTP:", r.status)


def submit_only(token: str) -> None:
    app, ver = find_app_and_version(token)
    app_id, ver_id = app["id"], ver["id"]
    _, builds = asc_req("GET", f"/v1/builds?filter[app]={app_id}&sort=-uploadedDate&limit=5", token)
    valid_build = next((b for b in builds.get("data", []) if b["attributes"].get("processingState") == "VALID"), None)
    assert valid_build, "No VALID build found on ASC yet"
    if valid_build["attributes"].get("usesNonExemptEncryption") is None:
        asc_req("PATCH", f"/v1/builds/{valid_build['id']}", token, {"data": {"type": "builds", "id": valid_build["id"], "attributes": {"usesNonExemptEncryption": False}}})
    asc_req("PATCH", f"/v1/appStoreVersions/{ver_id}/relationships/build", token, {"data": {"type": "builds", "id": valid_build["id"]}})

    _, iaps = asc_req("GET", f"/v1/apps/{app_id}/inAppPurchasesV2?filter[productId]={PRO_PRODUCT_ID}", token)
    iap_id = iaps["data"][0]["id"]
    _, iap_vers = asc_req("GET", f"/v2/inAppPurchases/{iap_id}/versions", token)
    iap_ver_id = iap_vers["data"][0]["id"]

    _, subs = asc_req("GET", f"/v1/apps/{app_id}/reviewSubmissions?filter[state]=READY_FOR_REVIEW,UNRESOLVED_ISSUES", token)
    draft = subs["data"][0] if subs.get("data") else None
    sub_id = (
        draft["id"]
        if draft
        else asc_req("POST", "/v1/reviewSubmissions", token, {"data": {"type": "reviewSubmissions", "attributes": {"platform": "IOS"}, "relationships": {"app": {"data": {"type": "apps", "id": app_id}}}}})[1]["data"]["id"]
    )
    _, ex_items = asc_req("GET", f"/v1/reviewSubmissions/{sub_id}/items?include=appStoreVersion,inAppPurchaseVersion", token)
    attached = set()
    for it in ex_items.get("data", []):
        for rk in ("appStoreVersion", "inAppPurchaseVersion"):
            rd = (it.get("relationships", {}).get(rk) or {}).get("data")
            if rd:
                attached.add(rd["id"])
    if ver_id not in attached:
        asc_req("POST", "/v1/reviewSubmissionItems", token, {"data": {"type": "reviewSubmissionItems", "relationships": {"reviewSubmission": {"data": {"type": "reviewSubmissions", "id": sub_id}}, "appStoreVersion": {"data": {"type": "appStoreVersions", "id": ver_id}}}}})
    if iap_ver_id not in attached:
        asc_req("POST", "/v1/reviewSubmissionItems", token, {"data": {"type": "reviewSubmissionItems", "relationships": {"reviewSubmission": {"data": {"type": "reviewSubmissions", "id": sub_id}}, "inAppPurchaseVersion": {"data": {"type": "inAppPurchaseVersions", "id": iap_ver_id}}}}})
    asc_req("PATCH", f"/v1/reviewSubmissions/{sub_id}", token, {"data": {"type": "reviewSubmissions", "id": sub_id, "attributes": {"submitted": True}}})
    print(f"SUBMITTED_PASSSNAP_V1_AND_IAP: {sub_id}")


def print_status(token: str) -> None:
    app, ver = find_app_and_version(token)
    print(f"App: {app['attributes'].get('name')} | id={app['id']} | Version {ver['attributes'].get('versionString')} state={ver['attributes'].get('appStoreState')}")
    _, iaps = asc_req("GET", f"/v1/apps/{app['id']}/inAppPurchasesV2?limit=5", token)
    for iap in iaps.get("data", []):
        print(f"  IAP {iap['attributes'].get('productId')} id={iap['id']} state={iap['attributes'].get('state')}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--configure", action="store_true")
    parser.add_argument("--upload-build-only", action="store_true")
    parser.add_argument("--submit-only", action="store_true")
    args = parser.parse_args()
    token = make_token()
    if args.configure:
        configure_all(token)
    elif args.upload_build_only:
        dispatch_cloud_build()
    elif args.submit_only:
        submit_only(token)
    else:
        print_status(token)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
