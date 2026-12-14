"""Capture deterministic stills from the local Vite scene itself, without chrome."""

import base64
import os
from playwright.sync_api import sync_playwright
from sources import OUT

RENDER = """async night => {
  const {createRio3DWorld} = await import('/src/terminal/agent/seamind-rio-3d-engine.ts');
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {antialias:true, preserveDrawingBuffer:true});
  if (!gl) throw new Error('WebGL2 is required');
  const controller = new AbortController();
  const detail = Promise.withResolvers();
  const scene = await createRio3DWorld(canvas, controller.signal, detail.resolve, night);
  try {
    scene.resize(1504,990,1);
    const draw = () => scene.render(0, {isDark:night},
        {animated:false, colorMode:night?'cobalt':'emerald'}, null);
    draw();
    // The overview has a mid-resolution monument. The district is its only
    // secondary request at this resolution.
    await Promise.race([detail.promise, new Promise((_, reject) =>
      setTimeout(() => reject(Error("District did not load")), 15000))]);
    draw();
    gl.finish();
    return canvas.toDataURL('image/webp',.91);
  } finally {
    controller.abort();
  }
}"""

if __name__ == "__main__":
    with sync_playwright() as pw:
        chromium = pw.chromium
        browser = chromium.launch(
            executable_path=os.getenv("RIO_CHROME", chromium.executable_path),
            args=["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
        )
        page = browser.new_page(viewport={"width": 1504, "height": 990})
        errors = []
        page.on(
            "console",
            lambda msg: errors.append(msg.text) if msg.type == "error" else None,
        )
        page.goto("http://127.0.0.1:1420/rio/manifest.json")
        renders = {}
        for name in ("overview", "night"):
            data = page.evaluate(RENDER, name == "night")
            if errors or not data.startswith("data:image/webp;base64,"):
                raise RuntimeError(errors or "WebP encoding failed")
            renders[name] = base64.b64decode(data.partition(",")[2])
        browser.close()
        for name, data in renders.items():
            (OUT / (name + ".webp")).write_bytes(data)
            print(name, len(data))
