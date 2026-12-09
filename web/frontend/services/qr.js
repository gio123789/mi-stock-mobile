import QRCode from 'qrcode';

/**
 * QR del producto: guarda su código de barras (codigo_barras), que es lo que
 * la app móvil busca al escanear (GET /productos/buscar?codigo_barras=...).
 */
export function qrSvg(code) {
  return QRCode.toString(String(code || '').trim(), {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    color: { dark: '#000000', light: '#FFFFFF' },
  });
}

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Abre la etiqueta del producto en una ventana aparte y lanza la impresión. */
export async function printQrLabel(producto) {
  // La ventana se abre antes del await para que el navegador no la bloquee.
  const win = window.open('', '_blank', 'width=420,height=560');
  if (!win) throw new Error('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes.');
  const svg = await qrSvg(producto.codigo_barras);
  win.document.write(`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Etiqueta ${escapeHtml(producto.codigo)}</title>
<style>
  body { margin: 0; display: flex; justify-content: center; font-family: Roboto, 'Segoe UI', Arial, sans-serif; color: #000; }
  .label { width: 60mm; margin: 8mm; padding: 4mm; text-align: center; border: 1px dashed #999; }
  h1 { margin: 0 0 1mm; font-size: 13pt; }
  p { margin: 0 0 2mm; font-size: 9pt; }
  .qr svg { width: 45mm; height: 45mm; display: block; margin: 0 auto; }
  .code { font-family: monospace; font-size: 10pt; letter-spacing: 1px; }
  @media print { .label { margin: 0; border: none; } }
</style>
</head>
<body>
  <div class="label">
    <h1>${escapeHtml(producto.nombre)}</h1>
    <p>Código: ${escapeHtml(producto.codigo)}</p>
    <div class="qr">${svg}</div>
    <div class="code">${escapeHtml(producto.codigo_barras)}</div>
  </div>
</body>
</html>`);
  win.document.close();
  win.focus();
  win.addEventListener('afterprint', () => win.close());
  win.print();
}
