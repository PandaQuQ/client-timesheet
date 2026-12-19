import { h } from "signal-dom";
import qrcode from "qrcode-generator";

/**
 * QR code drawn locally from the otpauth URI (qrcode-generator, no network, no third-party service) as one SVG path.
 * The URI holds the TOTP secret: it is never logged or sent anywhere.
 */
export function QrCode({ value, label }: { value: string; label: string | (() => string) }) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!qr.isDark(y, x)) {
        x++;
        continue;
      }
      const start = x;
      while (x < n && qr.isDark(y, x)) x++;
      d += "M" + start + " " + y + "h" + (x - start) + "v1h-" + (x - start) + "z";
    }
  }
  return h(
    "div",
    { class: "qr" },
    h(
      "svg",
      {
        viewBox: "-2 -2 " + (n + 4) + " " + (n + 4),
        role: "img",
        "aria-label": label,
        "shape-rendering": "crispEdges",
      },
      h("rect", { x: "-2", y: "-2", width: n + 4, height: n + 4, fill: "#fff" }),
      h("path", { d, fill: "#000" }),
    ),
  );
}
