import qrcode from "qrcode-generator";
import { useMemo } from "react";

/**
 * QR code drawn locally from the otpauth URI (qrcode-generator, no network, no third-party service) as one SVG path.
 * The URI holds the TOTP secret: it is never logged or sent anywhere.
 */
export function QrCode({ value, label }: { value: string; label: string }) {
  const { size, d } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    let path = "";
    for (let y = 0; y < n; y++) {
      let x = 0;
      while (x < n) {
        if (!qr.isDark(y, x)) {
          x++;
          continue;
        }
        const start = x;
        while (x < n && qr.isDark(y, x)) x++;
        path += "M" + start + " " + y + "h" + (x - start) + "v1h-" + (x - start) + "z";
      }
    }
    return { size: n, d: path };
  }, [value]);
  return (
    <div className="qr">
      <svg viewBox={"-2 -2 " + (size + 4) + " " + (size + 4)} role="img" aria-label={label} shapeRendering="crispEdges">
        <rect x="-2" y="-2" width={size + 4} height={size + 4} fill="#fff" />
        <path d={d} fill="#000" />
      </svg>
    </div>
  );
}
