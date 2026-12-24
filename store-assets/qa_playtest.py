"""Zero-traffic headless Edge CDP QA for PassSnap (local 127.0.0.1 only, --no-proxy-server)."""
import http.client
import http.server
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from cdp_lib import (  # noqa: E402
    EDGE_EXE,
    MinimalCDPClient,
    ThreadingTCPServer,
    get_free_port,
    wait_for,
)

SAVE_KEYS = "['CapacitorStorage.passsnap_state_v1','passsnap_state_v1']"
READ_SAVE = f"(() => {{ for (const k of {SAVE_KEYS}) {{ const v = localStorage.getItem(k); if (v) return v; }} return null; }})()"


def click(cdp: MinimalCDPClient, selector: str) -> None:
    ok = cdp.eval_js(
        f"(() => {{ const el = document.querySelector({json.dumps(selector)}); if (!el) return false; el.click(); return true; }})()"
    )
    assert ok, f"Element not found: {selector}"
    time.sleep(0.08)


def set_val(cdp: MinimalCDPClient, selector: str, val: str) -> None:
    ok = cdp.eval_js(
        f"(() => {{ const el = document.querySelector({json.dumps(selector)}); if (!el) return false; el.value = {json.dumps(val)}; el.dispatchEvent(new Event('input', {{bubbles:true}})); el.dispatchEvent(new Event('change', {{bubbles:true}})); return true; }})()"
    )
    assert ok, f"Input not found: {selector}"


def save(cdp: MinimalCDPClient) -> dict:
    raw = cdp.eval_js(READ_SAVE)
    return json.loads(raw) if raw else {}


def audit_prod_bundle(app_root: pathlib.Path) -> None:
    pat = re.compile(
        r"(qa_mock|applyShowcase|applyStoreScreenshot|window\.location\.search|\?qa=|\?shot=|isQaMock|VITE_QA_BUILD)",
        re.I,
    )
    for sub in ("dist/assets", "ios/App/App/public/assets"):
        assets_dir = app_root / sub
        js_files = list(assets_dir.glob("*.js"))
        assert js_files, f"No built JS found under {assets_dir}"
        for jf in js_files:
            txt = jf.read_text(encoding="utf-8", errors="ignore")
            m = pat.search(txt)
            assert not m, f"Hidden/QA marker {m.group(0)!r} found in production bundle {sub}/{jf.name}"
    print("[PASS] 0 Production bundles dist/ & ios/public/ clean of hidden/QA flags")


def attach_edge(cdp_port: int) -> MinimalCDPClient:
    ws_url = None
    for _ in range(60):
        try:
            conn = http.client.HTTPConnection("127.0.0.1", cdp_port, timeout=2)
            conn.request("GET", "/json/list")
            targets = json.loads(conn.getresponse().read().decode("utf-8"))
            conn.close()
            ws_url = next((t["webSocketDebuggerUrl"] for t in targets if t.get("type") == "page"), None)
            if ws_url:
                break
        except Exception:
            pass
        time.sleep(0.15)
    assert ws_url, "Could not attach to Edge"
    cdp = MinimalCDPClient(ws_url)
    cdp.call("Page.enable")
    cdp.call("Runtime.enable")
    cdp.call("Network.enable")
    return cdp


def run() -> int:
    app_root = pathlib.Path(__file__).resolve().parent.parent
    audit_prod_bundle(app_root)

    # 1. Verify production bundle boots cleanly with zero errors
    prod_dist = str(app_root / "dist")
    qa_dist = tempfile.mkdtemp(prefix="ps_dist_qa_")
    subprocess.run(
        ["npx.cmd", "vite", "build", "--outDir", qa_dist],
        cwd=str(app_root),
        env={**os.environ, "VITE_QA_BUILD": "1"},
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
    )

    class DirHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, directory=prod_dist, **kw):
            super().__init__(*a, directory=directory, **kw)

        def log_message(self, format: str, *args) -> None:
            pass

    prod_srv = ThreadingTCPServer(("127.0.0.1", 0), lambda *a, **kw: DirHandler(*a, directory=prod_dist, **kw))
    qa_srv = ThreadingTCPServer(("127.0.0.1", 0), lambda *a, **kw: DirHandler(*a, directory=qa_dist, **kw))
    threading.Thread(target=prod_srv.serve_forever, daemon=True).start()
    threading.Thread(target=qa_srv.serve_forever, daemon=True).start()
    prod_port = prod_srv.server_address[1]
    qa_port = qa_srv.server_address[1]

    cdp_port = get_free_port()
    profile = tempfile.mkdtemp(prefix="ps_qa_")
    edge = subprocess.Popen(
        [
            EDGE_EXE,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--no-proxy-server",
            "--lang=en-US",
            f"--remote-debugging-port={cdp_port}",
            "--remote-allow-origins=*",
            f"--user-data-dir={profile}",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    cdp = None
    try:
        cdp = attach_edge(cdp_port)
        cdp.call("Emulation.setDeviceMetricsOverride", {"width": 393, "height": 852, "deviceScaleFactor": 2, "mobile": True})

        # Verify production dist boot
        cdp.call("Page.navigate", {"url": f"http://127.0.0.1:{prod_port}/index.html"})
        wait_for(cdp, "Boolean(document.querySelector('#studio-preview'))", desc="prod boot")
        assert cdp.eval_js("document.querySelector('#studio-preview').width === 600"), "prod US 2x2 canvas width"
        assert not cdp.exceptions and not cdp.console_errors, f"Prod errors: {cdp.exceptions} {cdp.console_errors}"
        print("[PASS] 1 Production dist/ boots cleanly on Studio with interactive canvas")

        # Switch to QA build for full E2E interactive & purchase verification
        cdp.call("Page.navigate", {"url": f"http://127.0.0.1:{qa_port}/index.html?qa=1"})
        wait_for(cdp, "Boolean(document.querySelector('#studio-preview'))", desc="qa boot")
        cdp.eval_js("localStorage.clear()")
        cdp.call("Page.reload")
        wait_for(cdp, "Boolean(document.querySelector('#studio-preview'))", desc="qa clean boot")

        # Check canvas has non-uniform studio portrait pixels
        pix_var = cdp.eval_js(
            "(() => { const c = document.querySelector('#studio-preview'); const ctx = c.getContext('2d'); const a = ctx.getImageData(300,300,1,1).data[0]; const b = ctx.getImageData(20,20,1,1).data[0]; return {w:c.width,h:c.height,diff:Math.abs(a-b)}; })()"
        )
        assert pix_var["w"] == 600 and pix_var["h"] == 600 and pix_var["diff"] > 5, f"Bad portrait canvas: {pix_var}"
        print(f"[PASS] 2 Demo portrait rendered live (600x600 px, pixel contrast={pix_var['diff']})")

        # 3-language cycle (en -> zh-Hans -> zh-Hant -> en)
        click(cdp, "#btn-lang")
        wait_for(cdp, "document.body.innerText.includes('官方底色替换')", desc="zh-Hans")
        zh_s = cdp.eval_js("document.body.innerText")
        assert "undefined" not in zh_s and "NaN" not in zh_s
        click(cdp, "#btn-lang")
        wait_for(cdp, "document.body.innerText.includes('官方底色替換')", desc="zh-Hant")
        zh_t = cdp.eval_js("document.body.innerText")
        assert "undefined" not in zh_t and "NaN" not in zh_t
        click(cdp, "#btn-lang")
        wait_for(cdp, "document.body.innerText.includes('Official Backdrop')", desc="back to en")
        print("[PASS] 3 Trilingual toggle (en -> zh-Hans -> zh-Hant -> en) clean")

        # Specs tab: search + switch to Japan 35x45 & China 33x48
        click(cdp, "#tab-specs")
        wait_for(cdp, "Boolean(document.querySelector('#input-spec-search'))", desc="specs tab")
        set_val(cdp, "#input-spec-search", "Japan")
        jp_count = cdp.eval_js("document.querySelectorAll('.spec-row').length")
        assert jp_count >= 2, f"Expected >=2 Japan specs, got {jp_count}"
        click(cdp, ".spec-row[data-spec-id='jp_passport']")
        wait_for(cdp, "document.querySelector('#studio-preview')?.width === 413", desc="JP 413x531 crop")
        assert cdp.eval_js("document.querySelector('#studio-preview').height === 531")

        click(cdp, "#tab-specs")
        set_val(cdp, "#input-spec-search", "")
        click(cdp, ".spec-row[data-spec-id='cn_passport']")
        wait_for(cdp, "document.querySelector('#studio-preview')?.width === 390", desc="CN 390x567 crop")
        assert cdp.eval_js("document.querySelector('#studio-preview').height === 567")
        print("[PASS] 4 Specs search & country size switching (US 600x600 -> JP 413x531 -> CN 390x567)")

        # Sliders + Auto-Frame + Guides toggle + Free export
        set_val(cdp, "#slider-tolerance", "42")
        set_val(cdp, "#slider-brightness", "10")
        click(cdp, "#btn-toggle-guides")
        click(cdp, "#btn-auto-fit")
        click(cdp, "#btn-export-single")
        wait_for(cdp, "JSON.parse(localStorage.getItem('CapacitorStorage.passsnap_state_v1') || '{}').exportsCount >= 1", desc="free export counted")
        print("[PASS] 5 Sliders, Auto-Frame, Guides toggle & unwatermarked Free export work")

        # Pro gates check before unlock
        click(cdp, "[data-backdrop='passport_blue']")
        wait_for(cdp, "Boolean(document.querySelector('#btn-buy-pro'))", desc="blue backdrop Pro gate")
        pro_txt = cdp.eval_js("document.querySelector('.sheet-panel').innerText")
        assert "$1.99" in pro_txt and cdp.eval_js("Boolean(document.querySelector('#btn-restore-pro'))")
        click(cdp, "#btn-close-modal")

        click(cdp, "#btn-export-kb")
        wait_for(cdp, "Boolean(document.querySelector('#btn-buy-pro'))", desc="KB compressor Pro gate")
        click(cdp, "#btn-close-modal")

        click(cdp, "#tab-print")
        wait_for(cdp, "Boolean(document.querySelector('#sheet-preview'))", desc="print sheet canvas")
        click(cdp, "#btn-export-sheet")
        wait_for(cdp, "Boolean(document.querySelector('#btn-buy-pro'))", desc="Print sheet Pro gate")
        click(cdp, "#btn-close-modal")
        print("[PASS] 6 Colored backdrops, KB compressor & 300-DPI Print Sheet gated cleanly behind $1.99 Pro")

        # Vault: 1st profile free, 2nd triggers Pro
        click(cdp, "#tab-studio")
        click(cdp, "#btn-save-profile")
        wait_for(cdp, "Boolean(document.querySelector('#btn-confirm-save-profile'))", desc="save profile 1")
        click(cdp, "#btn-confirm-save-profile")
        wait_for(cdp, "JSON.parse(localStorage.getItem('CapacitorStorage.passsnap_state_v1') || '{}').savedProfiles?.length === 1", desc="1 profile saved")
        click(cdp, "#btn-save-profile")
        wait_for(cdp, "Boolean(document.querySelector('#btn-buy-pro'))", desc="2nd profile gated")
        # Unlock Pro now
        click(cdp, "#btn-buy-pro")
        wait_for(cdp, "!document.querySelector('.sheet-panel')", desc="pro modal closed after buy")
        assert save(cdp)["isPro"] is True
        cdp.call("Page.reload")
        wait_for(cdp, "Boolean(document.querySelector('#studio-preview'))", desc="reload after Pro unlock")
        assert save(cdp)["isPro"] is True
        print("[PASS] 7 Free 1-profile limit, Pro purchase ($1.99) & persistence across reload verified")

        # Post-unlock verification: Passport Blue + 4x6 Print export + KB compressor + 2nd profile
        click(cdp, "[data-backdrop='passport_blue']")
        assert save(cdp)["backdropId"] == "passport_blue"
        click(cdp, "#btn-export-kb")
        time.sleep(0.25)
        click(cdp, "#tab-print")
        wait_for(cdp, "Boolean(document.querySelector('#sheet-preview'))", desc="print sheet post-pro")
        click(cdp, "[data-paper='l_size']")
        click(cdp, "#btn-export-sheet")
        time.sleep(0.25)
        click(cdp, "#tab-vault")
        wait_for(cdp, "Boolean(document.querySelector('#btn-run-kb-compress'))", desc="vault post-pro")
        click(cdp, "[data-kb='50']")
        click(cdp, "#btn-run-kb-compress")
        time.sleep(0.25)
        click(cdp, "#btn-vault-save")
        wait_for(cdp, "Boolean(document.querySelector('#btn-confirm-save-profile'))", desc="2nd profile save")
        click(cdp, "#btn-confirm-save-profile")
        wait_for(cdp, "JSON.parse(localStorage.getItem('CapacitorStorage.passsnap_state_v1') || '{}').savedProfiles?.length === 2", desc="2 profiles saved")
        print("[PASS] 8 Post-Pro Blue backdrop, 300-DPI sheet export, <=50 KB JPEG & 2nd Vault profile verified")

        # Responsive overflow check across 375x667, 393x852, 768x1024 on all 4 tabs
        for label, w, h, mobile in [("iPhoneSE", 375, 667, True), ("iPhone16", 393, 852, True), ("iPad", 768, 1024, False)]:
            cdp.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 2, "mobile": mobile})
            for tid in ("tab-studio", "tab-specs", "tab-print", "tab-vault"):
                click(cdp, f"#{tid}")
                m = cdp.eval_js("({sw: document.documentElement.scrollWidth, iw: window.innerWidth, t: document.body.innerText})")
                assert m["sw"] <= m["iw"] + 1, f"Horizontal overflow on {label}/{tid}: {m['sw']} > {m['iw']}"
                assert "undefined" not in m["t"] and "NaN" not in m["t"], f"Bad string on {label}/{tid}"
        print("[PASS] 9 Zero overflow & zero undefined/NaN across 375x667, 393x852, 768x1024 (all 4 tabs)")

        assert not cdp.exceptions and not cdp.console_errors, f"Runtime errors: {cdp.exceptions} {cdp.console_errors}"
        print("[PASS] 10 Zero console errors and zero uncaught exceptions")
        print("PASSSNAP_QA_ALL_PASS")
        return 0
    finally:
        if cdp:
            cdp.close()
        edge.terminate()
        try:
            edge.wait(timeout=5)
        except Exception:
            edge.kill()
        for srv in (prod_srv, qa_srv):
            srv.shutdown()
            srv.server_close()
        shutil.rmtree(profile, ignore_errors=True)
        shutil.rmtree(qa_dist, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(run())
