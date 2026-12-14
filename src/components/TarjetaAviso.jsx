import { useState } from 'react';
import {
  AlertTriangle, Archive, CheckCircle2, ClipboardCheck, Download, FileText, FileWarning,
  Flame, ImageIcon, Info, Loader2, Package, PackageCheck, PackageX, Trash2, Truck, Video, XCircle,
} from 'lucide-react';
import ModalConfirmar from './ModalConfirmar';
import { useAutoDismiss } from '../hooks/useAutoDismiss';
import { tipoDeAviso } from '../utils/tipoAviso';

export const ETIQUETA_ESTADO_PRODUCTO = {
  CONFORME: 'Todo me llegó bien',
  FRESCO: 'Fresco y refrigerado',
  TIBIO: 'Fresco pero tibio',
  EMBALAJE: 'Embalaje dañado o húmedo',
  DETERIORO: 'Presenta deterioro',
  OTRO: 'Problema reportado',
};

const TIPOS = {
  REPORTE_ENTREGA: {
    texto: 'Reporte de entrega',
    clase: 'bg-purple-500/15 text-purple-500 border-purple-500/30',
    icono: Package,
  },
  REPORTE_ENTREGA_PENDIENTE_DUENO: {
    texto: 'Respuesta pendiente de revisar',
    clase: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
    icono: Package,
  },
  RECEPCION_FALTANTES: {
    texto: 'Faltantes en la recepción',
    clase: 'bg-red-500/15 text-red-500 border-red-500/30',
    icono: PackageX,
  },
  RECEPCION_PEDIDO: {
    texto: 'Pedido recibido',
    clase: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
    icono: PackageCheck,
  },
  PEDIDO_APROBADO: {
    texto: 'Pedido aprobado',
    clase: 'bg-violet-500/15 text-violet-500 border-violet-500/30',
    icono: CheckCircle2,
  },
  PEDIDO_PENDIENTE: {
    texto: 'Pedido por aprobar',
    clase: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
    icono: ClipboardCheck,
  },
  PEDIDO_EN_PREPARACION: {
    texto: 'Pedido en preparación',
    clase: 'bg-sky-500/15 text-sky-500 border-sky-500/30',
    icono: Flame,
  },
  PEDIDO_ENTREGADO: {
    texto: 'Pedido entregado',
    clase: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
    icono: PackageCheck,
  },
  PEDIDO_LISTO: {
    texto: 'Pedido listo',
    clase: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
    icono: PackageCheck,
  },
  PEDIDO_EN_CAMINO: {
    texto: 'Pedido en camino',
    clase: 'bg-cyan-500/15 text-cyan-500 border-cyan-500/30',
    icono: Truck,
  },
  PEDIDO_CANCELADO: {
    texto: 'Pedido cancelado',
    clase: 'bg-red-500/15 text-red-500 border-red-500/30',
    icono: XCircle,
  },
  PEDIDO_RECHAZADO: {
    texto: 'Pedido rechazado',
    clase: 'bg-orange-500/15 text-orange-500 border-orange-500/30',
    icono: XCircle,
  },
  RECEPCION_PLANTA: {
    texto: 'Ingreso de planta',
    clase: 'bg-amber-500/15 text-amber-600 border-amber-500/30',
    icono: PackageCheck,
  },
  REPORTE_ROSTICERO: {
    texto: 'Reporte de rosticero',
    clase: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
    icono: Flame,
  },
  REVISION: {
    texto: 'Revisión',
    clase: 'bg-blue-500/15 text-blue-500 border-blue-500/30',
    icono: ClipboardCheck,
  },
  MULTA: {
    texto: 'Multa',
    clase: 'bg-red-500/15 text-red-500 border-red-500/30',
    icono: FileWarning,
  },
  OBSERVACION: {
    texto: 'Observación',
    clase: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
    icono: AlertTriangle,
  },
  ALERTA: {
    texto: 'Alerta',
    clase: 'bg-orange-500/15 text-orange-500 border-orange-500/30',
    icono: AlertTriangle,
  },
  INFO: {
    texto: 'Información',
    clase: 'bg-slate-500/15 text-slate-500 border-slate-500/30',
    icono: Info,
  },
};

const TIPOS_REVISION = new Set(['MULTA', 'REVISION', 'OBSERVACION', 'ALERTA', 'INFO']);

const fechaLarga = (valor) => {
  if (!valor) return '';
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return '';
  return fecha.toLocaleString('es-BO', {
    timeZone: 'America/La_Paz',
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const URLs_VACIAS = {};
const ERRORES_VACIOS = {};
const TEMA_VACIO = {};

const escaparHtml = (valor) => String(valor ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

const fechaRecibo = (valor) => {
  if (!valor) return 'No registrada';
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return 'No registrada';
  return fecha.toLocaleString('es-BO', {
    timeZone: 'America/La_Paz',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
};

const crearHtmlRecibo = (aviso, urls) => {
  const fotos = [
    aviso.foto_url && { ruta: aviso.foto_url, etiqueta: 'Foto de entrega' },
    aviso.firma_url && { ruta: aviso.firma_url, etiqueta: 'Firma de recepción' },
    ...(aviso.fotos_extra || []).map((ruta, indice) => ({
      ruta,
      etiqueta: `Foto adicional ${indice + 1}`,
    })),
  ].filter((evidencia) => evidencia?.ruta);
  const imagenes = fotos.map(({ ruta, etiqueta }) => {
    const url = urls[ruta];
    if (!url) throw new Error('Espera a que carguen las evidencias antes de imprimir el recibo.');
    const urlSegura = new URL(url, window.location.origin);
    if (!['http:', 'https:'].includes(urlSegura.protocol)) {
      throw new Error('La URL de una evidencia no es válida para imprimir el recibo.');
    }
    return `<figure><img src="${escaparHtml(urlSegura.href)}" alt="${escaparHtml(etiqueta)}"><figcaption>${escaparHtml(etiqueta)}</figcaption></figure>`;
  }).join('');
  const faltantes = Number(aviso.faltantes) || 0;
  const fila = (etiqueta, valor) => (
    `<div class="fila"><span>${escaparHtml(etiqueta)}</span><strong>${escaparHtml(valor)}</strong></div>`
  );

  return `<!doctype html>
    <html lang="es">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Recibo pedido #${escaparHtml(aviso.pedido_id)}</title>
        <style>
          * { box-sizing: border-box; }
          body { margin: 0; padding: 28px; color: #0c0908; font: 14px Arial, sans-serif; }
          main { max-width: 720px; margin: 0 auto; border: 1px solid #d6d3d1; border-radius: 12px; padding: 28px; }
          header { border-bottom: 3px solid #fcc302; padding-bottom: 16px; margin-bottom: 18px; }
          h1 { margin: 0 0 6px; font-size: 22px; }
          header p, .nota { margin: 0; color: #57534e; }
          .fila { display: flex; justify-content: space-between; gap: 20px; padding: 11px 0; border-bottom: 1px solid #e7e5e4; }
          .fila span { color: #57534e; }
          .fila strong { text-align: right; }
          .nota { margin-top: 16px; white-space: pre-wrap; }
          h2 { margin: 22px 0 10px; font-size: 15px; }
          .evidencias { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
          figure { margin: 0; }
          img { display: block; width: 100%; max-height: 280px; object-fit: contain; border: 1px solid #d6d3d1; border-radius: 8px; }
          figcaption { margin-top: 5px; color: #57534e; font-size: 11px; }
          footer { margin-top: 24px; color: #78716c; font-size: 11px; text-align: center; }
          @media print { body { padding: 0; } main { border: 0; padding: 0; } }
        </style>
      </head>
      <body>
        <main>
          <header>
            <h1>Recibo de recepción de pedido</h1>
            <p>Sistema Control Pollo · ${escaparHtml(aviso.sucursal_nombre || 'Sucursal')}</p>
          </header>
          ${fila('Pedido', `#${aviso.pedido_id ?? '—'}`)}
          ${fila('Fecha de recepción', fechaRecibo(aviso.creado_en))}
          ${fila('Recibido por', aviso.recibido_por || 'No registrado')}
          ${fila('Unidades solicitadas', aviso.unidades_pedidas ?? 'No registradas')}
          ${fila('Unidades recibidas', aviso.unidades_recibidas ?? 'No registradas')}
          ${fila('Unidades faltantes', faltantes)}
          ${aviso.observaciones_recepcion
            ? `<p class="nota"><strong>Observaciones:</strong> ${escaparHtml(aviso.observaciones_recepcion)}</p>`
            : ''}
          ${imagenes ? `<h2>Comprobante y evidencias</h2><section class="evidencias">${imagenes}</section>` : ''}
          <footer>Recibo generado desde el comprobante de recepción del sistema.</footer>
        </main>
      </body>
    </html>`;
};

const convertirImagenDataUrl = async (url) => {
  const respuesta = await fetch(url);
  if (!respuesta.ok) throw new Error(`El servidor respondió ${respuesta.status}.`);
  const archivo = await respuesta.blob();
  return new Promise((resolver, rechazar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(lector.result);
    lector.onerror = () => rechazar(new Error('No se pudo leer la imagen del comprobante.'));
    lector.readAsDataURL(archivo);
  });
};

const descargarReciboPdf = async (aviso, urls) => {
  const { jsPDF } = await import('jspdf');
  const documento = new jsPDF();
  const margen = 16;
  const ancho = documento.internal.pageSize.getWidth();
  const alto = documento.internal.pageSize.getHeight();
  let y = 20;

  documento.setFont('helvetica', 'bold');
  documento.setFontSize(18);
  documento.text('Recibo de recepción de pedido', margen, y);
  y += 9;
  documento.setFont('helvetica', 'normal');
  documento.setFontSize(10);
  documento.text(`Sistema Control Pollo · ${aviso.sucursal_nombre || 'Sucursal'}`, margen, y);
  y += 12;

  const filas = [
    ['Pedido', `#${aviso.pedido_id ?? '—'}`],
    ['Fecha de recepción', fechaRecibo(aviso.creado_en)],
    ['Recibido por', aviso.recibido_por || 'No registrado'],
    ['Unidades solicitadas', aviso.unidades_pedidas ?? 'No registradas'],
    ['Unidades recibidas', aviso.unidades_recibidas ?? 'No registradas'],
    ['Unidades faltantes', Number(aviso.faltantes) || 0],
  ];
  filas.forEach(([etiqueta, valor]) => {
    documento.setFont('helvetica', 'bold');
    documento.text(`${etiqueta}:`, margen, y);
    documento.setFont('helvetica', 'normal');
    documento.text(String(valor), margen + 48, y);
    y += 7;
  });

  if (aviso.observaciones_recepcion) {
    y += 2;
    documento.setFont('helvetica', 'bold');
    documento.text('Observaciones:', margen, y);
    documento.setFont('helvetica', 'normal');
    const lineas = documento.splitTextToSize(aviso.observaciones_recepcion, ancho - margen * 2);
    documento.text(lineas, margen, y + 6);
    y += lineas.length * 5 + 9;
  }

  const evidencias = [
    aviso.foto_url && { ruta: aviso.foto_url, etiqueta: 'Foto de entrega' },
    aviso.firma_url && { ruta: aviso.firma_url, etiqueta: 'Firma de recepción' },
    ...(aviso.fotos_extra || []).map((ruta, indice) => ({
      ruta,
      etiqueta: `Foto adicional ${indice + 1}`,
    })),
  ].filter((evidencia) => evidencia?.ruta);

  if (evidencias.length) {
    y += 2;
    documento.setFont('helvetica', 'bold');
    documento.text('Comprobante y evidencias', margen, y);
    y += 8;
    const anchoImagen = (ancho - margen * 2 - 8) / 2;
    let alturaFila = 0;
    const imagenes = await Promise.all(evidencias.map(async ({ ruta, etiqueta }) => {
      const url = urls[ruta];
      if (!url) throw new Error(`No se pudo preparar ${etiqueta.toLowerCase()}. Actualiza la bandeja e inténtalo otra vez.`);
      const imagen = await convertirImagenDataUrl(url);
      const propiedades = documento.getImageProperties(imagen);
      return {
        imagen,
        etiqueta,
        anchoDibujado: Math.min(anchoImagen, 86),
        altoDibujado: Math.min(58, Math.min(anchoImagen, 86) * propiedades.height / propiedades.width),
      };
    }));
    imagenes.forEach(({ imagen, etiqueta, anchoDibujado, altoDibujado }, indice) => {
      const columna = indice % 2;
      const altoFila = Math.max(altoDibujado, imagenes[indice + 1]?.altoDibujado || 0);
      if (columna === 0 && y + altoFila + 14 > alto - margen) {
        documento.addPage();
        y = 20;
      }
      const x = margen + columna * (anchoImagen + 8);
      documento.setFont('helvetica', 'normal');
      documento.setFontSize(9);
      documento.text(etiqueta, x, y);
      documento.addImage(imagen, x, y + 3, anchoDibujado, altoDibujado);
      alturaFila = Math.max(alturaFila, altoDibujado);
      if (columna === 1 || indice === evidencias.length - 1) {
        y += alturaFila + 12;
        alturaFila = 0;
      }
    });
  }

  documento.save(`recibo-pedido-${aviso.pedido_id || aviso.id}.pdf`);
};

/**
 * Tarjeta de un aviso. Se usa en la campana del panel y en la
 * bandeja completa, para que se vean igual en los dos lados.
 */
export default function TarjetaAviso({
  aviso,
  urls = URLs_VACIAS,
  miniaturas = URLs_VACIAS,
  erroresUrl = ERRORES_VACIOS,
  erroresMiniatura = ERRORES_VACIOS,
  theme = TEMA_VACIO,
  onAbrir,
  onVerFoto,
  onMarcarLeida,
  onArchivar,
  onRestaurar,
  onMoverAPapelera,
  onRestaurarDePapelera,
  onEliminarDefinitivo,
}) {
  const [descargandoRuta, setDescargandoRuta] = useState(null);
  const [descargandoRecibo, setDescargandoRecibo] = useState(false);
  const [errorDescarga, setErrorDescarga] = useState('');
  const [errorImpresion, setErrorImpresion] = useState('');
  const [errorAccion, setErrorAccion] = useState('');
  useAutoDismiss(errorDescarga, setErrorDescarga, '');
  useAutoDismiss(errorImpresion, setErrorImpresion, '');
  useAutoDismiss(errorAccion, setErrorAccion, '');
  const [confirmar, setConfirmar] = useState(null);
  const [procesandoConfirm, setProcesandoConfirm] = useState(false);
  const [miniaturasFallidas, setMiniaturasFallidas] = useState({});
  const {
    borde = 'border-gray-200',
    texto = 'text-gray-900',
    tenue = 'text-gray-500',
    hoja = 'bg-white',
    suave = 'bg-gray-50',
  } = theme;

  // El tipo real del aviso. La tabla tiene dos columnas ("tipo" y
  // "tipo_notificacion") y a veces una queda en INFO: se usa la
  // que dice la verdad, asi el chip y el boton dicen lo correcto.
  const tipoAviso = tipoDeAviso(aviso);

  const tipo = TIPOS[tipoAviso] || {
    texto: tipoAviso || 'Aviso',
    clase: 'bg-gray-500/15 text-gray-500 border-gray-500/30',
    icono: Package,
  };
  // La tabla tiene dos columnas de sucursal: la normal y la de las
  // revisiones viejas. Se usa la que tenga dato.
  const sucursalNombre = aviso.sucursal_nombre || aviso.sucursal_nombre_notif;
  const esAvisoRecepcion = ['RECEPCION_PEDIDO', 'RECEPCION_FALTANTES'].includes(tipoAviso);
  // El boton dice que va a abrir: el recibo, la multa, el aviso o
  // el pedido. Antes decia "Ver el pedido" para todo y por eso
  // parecia que llevaba al lugar equivocado.
  const etiquetaAbrir = tipoAviso === 'RECEPCION_PLANTA'
    ? 'Ver el ingreso de planta'
    : tipoAviso === 'MULTA'
    ? 'Ver la multa'
    : esAvisoRecepcion
    ? 'Ver el pedido'
    : TIPOS_REVISION.has(tipoAviso)
      ? 'Ver el aviso'
      : 'Ver el pedido';
  const IconoTipo = tipo.icono;

  const rutasRecibo = [...new Set([
    aviso.foto_url,
    aviso.firma_url,
    ...(aviso.fotos_extra || []),
  ].filter(Boolean))];
  const reciboListo = rutasRecibo.every((ruta) => Boolean(urls[ruta]));

  const evidencias = [
    aviso.foto_url && { ruta: aviso.foto_url, etiqueta: 'Foto de entrega' },
    aviso.firma_url && { ruta: aviso.firma_url, etiqueta: 'Firma de recepción' },
    ...(aviso.fotos_extra || []).map((ruta, indice) => ({
      ruta,
      etiqueta: `Foto de apoyo ${indice + 1}`,
    })),
    ...(aviso.fotos_observaciones || []).map((ruta, indice) => ({
      ruta,
      etiqueta: `Foto de observación ${indice + 1}`,
    })),
  ].filter((evidencia) => evidencia?.ruta);
  const evidenciasUnicas = [...new Map(evidencias.map((evidencia) => [evidencia.ruta, evidencia])).values()];

  const descargarEvidencia = async (ruta) => {
    const url = urls[ruta];
    if (!url) {
      setErrorDescarga('No se pudo preparar el archivo. Actualiza la bandeja e inténtalo otra vez.');
      return;
    }

    setDescargandoRuta(ruta);
    setErrorDescarga('');
    try {
      const respuesta = await fetch(url);
      if (!respuesta.ok) throw new Error(`El servidor respondió ${respuesta.status}.`);
      const archivo = await respuesta.blob();
      const urlTemporal = URL.createObjectURL(archivo);
      const enlace = document.createElement('a');
      enlace.href = urlTemporal;
      enlace.download = ruta.split('/').pop() || 'evidencia-pedido';
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      window.setTimeout(() => URL.revokeObjectURL(urlTemporal), 1000);
    } catch (error) {
      setErrorDescarga(`No se pudo descargar ${ruta.split('/').pop()}: ${error.message || 'error de conexión'}`);
    } finally {
      setDescargandoRuta(null);
    }
  };

  const imprimirRecibo = () => {
    setErrorImpresion('');
    let contenido;
    try {
      contenido = crearHtmlRecibo(aviso, urls);
    } catch (error) {
      setErrorImpresion(error.message);
      return;
    }

    const ventana = window.open('', '_blank');
    if (!ventana) {
      setErrorImpresion('El navegador bloqueó la ventana de impresión. Permite ventanas emergentes e inténtalo otra vez.');
      return;
    }
    ventana.document.open();
    ventana.document.write(contenido);
    ventana.document.close();
    const imagenesLista = Array.from(ventana.document.images).map((imagen) => (
      imagen.complete
        ? Promise.resolve()
        : new Promise((resolver) => {
          imagen.onload = resolver;
          imagen.onerror = resolver;
        })
    ));
    Promise.all(imagenesLista).then(() => {
      if (ventana.closed) return;
      ventana.focus();
      ventana.print();
    });
  };

  const descargarRecibo = async () => {
    setDescargandoRecibo(true);
    setErrorImpresion('');
    try {
      await descargarReciboPdf(aviso, urls);
    } catch (error) {
      setErrorImpresion(`No se pudo descargar el recibo: ${error.message || 'error de conexión'}`);
    } finally {
      setDescargandoRecibo(false);
    }
  };

  const ejecutarAccion = async (accion, cerrarModal = false) => {
    setErrorAccion('');
    if (cerrarModal) setProcesandoConfirm(true);
    try {
      await accion(aviso);
      if (cerrarModal) setConfirmar(null);
    } catch (error) {
      const mensaje = error.message || 'No se pudo completar la acción.';
      setErrorAccion(mensaje);
      // El error tambien va al modal: si queda solo en la tarjeta,
      // el modal lo tapa y el usuario cree que el boton no funciona.
      if (cerrarModal) {
        setConfirmar((actual) => (actual ? { ...actual, error: mensaje } : actual));
      }
    } finally {
      if (cerrarModal) setProcesandoConfirm(false);
    }
  };

  const eliminarDefinitivo = () => {
    setConfirmar({
      titulo: 'Eliminar aviso definitivamente',
      mensaje: 'Se borra TU copia de este aviso de la base de datos y no se puede deshacer. A las demas personas que tambien lo tienen les sigue apareciendo hasta que lo archiven ellas. Si solo querés sacarlo de tu bandeja, usá "Mandar a la papelera".',
      labelConfirmar: 'Eliminar mi copia',
      variante: 'danger',
      onConfirmar: () => ejecutarAccion(onEliminarDefinitivo, true),
    });
  };

  const mandarAPapelera = () => {
    setConfirmar({
      titulo: 'Mandar a la papelera',
      mensaje: 'Este aviso deja de verse en tu bandeja, pero no se borra: lo podes restaurar desde la pestana Papelera. Solo te afecta a vos, a los demas les sigue apareciendo.',
      labelConfirmar: 'Mandar a la papelera',
      variante: 'warning',
      onConfirmar: () => ejecutarAccion(onMoverAPapelera, true),
    });
  };

  return (
    <article className={`rounded-xl border p-4 ${borde} ${hoja} ${aviso.leido ? 'opacity-80' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <span className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[10px] font-bold ${tipo.clase}`}>
            <IconoTipo size={11} /> {tipo.texto}
          </span>
          <h3 className={`mt-1.5 text-sm font-extrabold ${texto}`}>{aviso.titulo}</h3>
          <p className={`mt-0.5 text-[11px] ${tenue}`}>
            {sucursalNombre || (tipoAviso === 'RECEPCION_PLANTA' ? 'Planta' : 'Sucursal')}
            {aviso.origen_nombre ? ` - ${aviso.origen_nombre}` : ''}
            {aviso.creado_en ? ` - ${fechaLarga(aviso.creado_en)}` : ''}
          </p>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-end gap-1.5">
          {aviso.eliminado && (
            <span className="rounded-lg bg-slate-500/10 px-2 py-1 text-[10px] font-bold text-slate-500">
              En la papelera
            </span>
          )}
          {aviso.archivado && !aviso.eliminado && (
            <span className="rounded-lg bg-slate-500/10 px-2 py-1 text-[10px] font-bold text-slate-500">
              Archivado por vos
            </span>
          )}
          {!aviso.leido && (
            <span className="flex items-center gap-1 rounded-lg bg-red-500/10 px-2 py-1 text-[10px] font-bold text-red-500">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500" /> Sin leer
            </span>
          )}
        </div>
      </div>

      {aviso.mensaje && (
        <p className={`mt-2 text-sm ${texto}`}>{aviso.mensaje}</p>
      )}

      {/* El aviso de ingreso de planta trae el numero de recibo: se
          muestra aparte para que el admin sepa que comprobante es. */}
      {tipoAviso === 'RECEPCION_PLANTA' && aviso.referencia_numero && (
        <p className={`mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1 text-[11px] font-bold text-amber-600`}>
          <FileText size={12} /> Recibo N° {aviso.referencia_numero}
        </p>
      )}

      {aviso.monto_multa != null && (
        <p className="mt-2 text-sm font-bold text-red-500">
          Monto de multa: Bs. {Number(aviso.monto_multa).toFixed(2)}
        </p>
      )}

      {(aviso.area_atencion_cliente || aviso.area_personal || aviso.area_comida || aviso.area_limpieza || aviso.area_infraestructura) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {aviso.area_atencion_cliente && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-500/10 text-blue-500">Atención al cliente</span>
          )}
          {aviso.area_personal && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-500/10 text-purple-500">Personal</span>
          )}
          {aviso.area_comida && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/10 text-amber-500">Comida</span>
          )}
          {aviso.area_limpieza && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/10 text-emerald-500">Limpieza</span>
          )}
          {aviso.area_infraestructura && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-gray-500/10 text-gray-500">Infraestructura</span>
          )}
        </div>
      )}

      {aviso.unidades_recibidas != null && (
        <div className={`mt-2 flex flex-wrap items-center gap-2 rounded-lg ${suave} px-3 py-2`}>
          {aviso.faltantes > 0
            ? <AlertTriangle size={14} className="text-amber-500" />
            : <CheckCircle2 size={14} className="text-emerald-500" />}
          <span className={`text-xs font-bold ${texto}`}>
            Recibió {aviso.unidades_recibidas} de {aviso.unidades_pedidas} unidades
          </span>
          {aviso.faltantes > 0 && (
            <span className="rounded-md bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-500">
              Faltan {aviso.faltantes}
            </span>
          )}
          {aviso.recibido_por && (
            <span className={`text-[11px] ${tenue}`}>Recibió: {aviso.recibido_por}</span>
          )}
        </div>
      )}

      {aviso.estado_producto && (
        <p className={`mt-2 text-sm ${texto}`}>
          <span className="font-bold">Estado del pollo:</span>{' '}
          {ETIQUETA_ESTADO_PRODUCTO[aviso.estado_producto] || aviso.estado_producto}
        </p>
      )}

      {aviso.observaciones_entrega && (
        <p className={`mt-1 whitespace-pre-wrap text-sm ${texto}`}>{aviso.observaciones_entrega}</p>
      )}

      {aviso.observaciones_recepcion && (
        <p className={`mt-1 whitespace-pre-wrap text-sm ${texto}`}>
          <span className="font-bold">Al recibir:</span> {aviso.observaciones_recepcion}
        </p>
      )}

      {evidenciasUnicas.length > 0 && (
        <div className="mt-2.5">
          <span className={`flex items-center gap-1 text-[10px] font-bold ${tenue}`}>
            <ImageIcon size={11} /> Comprobante y evidencias
          </span>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {evidenciasUnicas.map(({ ruta, etiqueta }) => {
              const url = urls[ruta];
              const miniatura = miniaturas[ruta];
              const falla = erroresUrl[ruta];
              return (
                <div key={ruta} className={`flex items-center gap-2 rounded-lg border p-2 ${borde}`}>
                  <button
                    type="button"
                    onClick={() => url && onVerFoto?.(url, etiqueta)}
                    disabled={!url}
                    className={`h-14 w-14 shrink-0 overflow-hidden rounded-md border ${borde} disabled:opacity-60`}
                    title={url ? `Visualizar ${etiqueta}` : `No se pudo abrir ${etiqueta}`}
                    aria-label={`Visualizar ${etiqueta}`}
                  >
                    {miniatura && !miniaturasFallidas[ruta] ? (
                      <img
                        src={miniatura}
                        alt={etiqueta}
                        loading="lazy"
                        decoding="async"
                        onError={() => setMiniaturasFallidas((actuales) => ({
                          ...actuales,
                          [ruta]: true,
                        }))}
                        className="h-full w-full object-cover"
                      />
                    ) : erroresMiniatura[ruta] || miniaturasFallidas[ruta] ? (
                      <span className="flex h-full w-full items-center justify-center" title="Miniatura no disponible; puedes abrir el original">
                        <ImageIcon size={16} className="text-amber-500" />
                      </span>
                    ) : falla === 'no-permiso' ? (
                      <span className="flex h-full w-full items-center justify-center" title="Sin permiso">
                        <AlertTriangle size={16} className="text-amber-500" />
                      </span>
                    ) : falla === 'no-existe' ? (
                      <span className="flex h-full w-full items-center justify-center" title="Archivo no encontrado">
                        <ImageIcon size={16} className="text-slate-400" />
                      </span>
                    ) : falla ? (
                      <span className="flex h-full w-full items-center justify-center" title="No se pudo abrir">
                        <ImageIcon size={16} className="text-slate-400" />
                      </span>
                    ) : (
                      <Loader2 size={16} className={`mx-auto animate-spin ${tenue}`} />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className={`truncate text-xs font-semibold ${texto}`}>{etiqueta}</p>
                    {url ? (
                      <button
                        type="button"
                        onClick={() => descargarEvidencia(ruta)}
                        disabled={descargandoRuta !== null}
                        className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-[10px] font-bold text-amber-600 transition hover:bg-amber-500/25 disabled:opacity-50"
                      >
                        {descargandoRuta === ruta
                          ? <Loader2 size={11} className="animate-spin" />
                          : <Download size={11} />}
                        Descargar
                      </button>
                    ) : (
                      <p className="mt-1 text-[10px] font-semibold text-amber-600">
                        {falla === 'no-permiso'
                          ? 'No tenes permiso para ver esta evidencia.'
                          : falla === 'no-existe'
                            ? 'El archivo ya no existe en Storage.'
                            : falla
                            ? 'No se pudo abrir la evidencia.'
                            : 'Cargando evidencia...'}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {errorDescarga && (
            <p role="alert" className="mt-2 text-xs font-medium text-red-500">{errorDescarga}</p>
          )}
        </div>
      )}

      {aviso.videos?.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className={`flex items-center gap-1 text-[10px] font-bold ${tenue}`}>
            <Video size={11} /> Videos
          </span>
          {aviso.videos.map((ruta, idx) => (
            <a
              key={ruta}
              href={urls[ruta] || ruta}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 rounded-lg bg-blue-500/15 px-2.5 py-1.5 text-[10px] font-bold text-blue-600 transition hover:bg-blue-500/25"
            >
              <Video size={11} /> Video {idx + 1}
            </a>
          ))}
        </div>
      )}

      {aviso.documento_url && (
        <div className="mt-2.5">
          <a
            href={urls[aviso.documento_url] || aviso.documento_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-[10px] font-bold text-amber-600 transition hover:bg-amber-500/25"
          >
            <FileText size={11} /> Ver documento
          </a>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {esAvisoRecepcion && (
          <>
            <button
              type="button"
              onClick={descargarRecibo}
              disabled={descargandoRecibo || !reciboListo}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-bold text-amber-700 transition hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-400"
            >
              {descargandoRecibo || !reciboListo
                ? <Loader2 size={12} className="animate-spin" />
                : <Download size={12} />}
              {descargandoRecibo ? 'Generando recibo...' : reciboListo ? 'Descargar recibo PDF' : 'Preparando recibo...'}
            </button>
            <button
              type="button"
              onClick={imprimirRecibo}
              disabled={!reciboListo}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition disabled:opacity-50 ${borde} ${tenue} hover:bg-slate-500/10`}
            >
              <FileText size={12} /> {reciboListo ? 'Imprimir' : 'Preparando...'}
            </button>
          </>
        )}
        {!aviso.leido && onMarcarLeida && (
          <button
            type="button"
            onClick={() => onMarcarLeida(aviso)}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${borde} ${tenue} hover:opacity-80`}
          >
            <CheckCircle2 size={12} /> Marcar como leído
          </button>
        )}
        {onAbrir && (
          <button
            type="button"
            onClick={() => onAbrir(aviso)}
            className="rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-bold text-amber-600 transition hover:bg-amber-500/25"
          >
            {etiquetaAbrir}
          </button>
        )}
        {onArchivar && !aviso.archivado && !aviso.eliminado && (
          <button
            type="button"
            onClick={() => ejecutarAccion(onArchivar)}
            title="Solo lo escondo de mi bandeja. A los demas no les pasa nada."
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${borde} ${tenue} hover:bg-slate-500/10`}
          >
            <Archive size={12} /> Archivar (solo para mí)
          </button>
        )}
        {onRestaurar && aviso.archivado && !aviso.eliminado && (
          <button
            type="button"
            onClick={() => ejecutarAccion(onRestaurar)}
            title="Vuelve a mi bandeja activa"
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-400"
          >
            <Archive size={12} /> Restaurar
          </button>
        )}
        {onMoverAPapelera && !aviso.eliminado && (
          <button
            type="button"
            onClick={mandarAPapelera}
            title="Deja de verse en mi bandeja, pero no se borra: lo puedo restaurar"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${borde} ${tenue} hover:bg-slate-500/10`}
          >
            <Trash2 size={12} /> Mandar a la papelera
          </button>
        )}
        {onRestaurarDePapelera && aviso.eliminado && (
          <button
            type="button"
            onClick={() => ejecutarAccion(onRestaurarDePapelera)}
            title="Saca este aviso de la papelera y vuelve a mi bandeja"
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-bold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-400"
          >
            <Archive size={12} /> Sacar de la papelera
          </button>
        )}
        {onEliminarDefinitivo && aviso.eliminado && (
          <button
            type="button"
            onClick={eliminarDefinitivo}
            title="Borra mi copia del aviso de la base de datos. No se puede deshacer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-bold text-red-600 transition hover:bg-red-500/20 dark:text-red-400"
          >
            <Trash2 size={12} /> Eliminar mi copia
          </button>
        )}
      </div>
      {errorImpresion && (
        <p role="alert" className="mt-2 text-xs font-medium text-red-500">{errorImpresion}</p>
      )}
      {errorAccion && (
        <p role="alert" className="mt-2 text-xs font-medium text-red-500">{errorAccion}</p>
      )}

      <ModalConfirmar
        config={confirmar}
        onCerrar={() => { if (!procesandoConfirm) setConfirmar(null); }}
        cargando={procesandoConfirm}
      />
    </article>
  );
}
