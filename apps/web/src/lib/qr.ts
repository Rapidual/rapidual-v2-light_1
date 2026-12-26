import QRCode from "qrcode";
import { storefrontUrl } from "./company";

export async function storeQrSvg(slug: string): Promise<string> {
  return QRCode.toString(storefrontUrl(slug), {
    type: "svg",
    margin: 1,
    width: 280,
    color: { dark: "#101828", light: "#FFFFFF" },
    errorCorrectionLevel: "M",
  });
}
