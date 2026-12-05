import { supabase } from '../config/supabaseClient';
import { evidenciasRepository } from './evidenciasRepository';
import { esColumnaFaltante } from './columnaFalta';
import { proveedoresRepository } from './proveedoresRepository';

// Si la base todavia no tiene las columnas de evidencia, la pantalla
// de planta no puede quedar en blanco: se listan los lotes igual, sin
// las fotos. Al correr el SQL aparecen solas.
const CAMPOS_DEVOLUCION = `devolucion:recepcion_devoluciones (
          estado_devolucion,
          unidades_devueltas,
          kilos_devueltos,
          cajas_devueltas,
          peso_neto_1,
          peso_neto_2,
          peso_neto_devolucion,
          peso_neto_final,
          monto_final,
          unidades_finales,
          confirmado_en
        )`;

const CAMPOS_DEVOLUCION_FASE2 = `devolucion:recepcion_devoluciones (
          estado_devolucion,
          unidades_devueltas,
          kilos_devueltos,
          cajas_devueltas,
          peso_neto_devolucion,
          peso_neto_final,
          unidades_finales,
          confirmado_en
        )`;

const CAMPOS_RECEPCION_COMPLETO = `
        id,
        numero_recibo,
        fecha,
        creado_en,
        kilos,
        unidades,
        precio_por_kilo,
        total_monto,
        promedio_kilo_unidad,
        observaciones,
        foto_url,
        total_cajas,
        peso_neto_1,
        firma_entrega_url,
        firma_recepcion_url,
        entregado_por_nombre,
        recibido_por_nombre,
        cantidad_lotes,
        detalle_lotes,
        fotos_lote,
        fotos_extra,
        ${CAMPOS_DEVOLUCION},
        proveedores ( nombre )
      `;

const CAMPOS_RECEPCION_FASE2 = CAMPOS_RECEPCION_COMPLETO
  .replace(CAMPOS_DEVOLUCION, CAMPOS_DEVOLUCION_FASE2);
const CAMPOS_RECEPCION_SIN_DEVOLUCION = CAMPOS_RECEPCION_FASE2
  .replace(`        ${CAMPOS_DEVOLUCION_FASE2},\n`, '');
const CAMPOS_RECEPCION_SIN_DETALLE = CAMPOS_RECEPCION_SIN_DEVOLUCION
  .replace('        detalle_lotes,\n', '');
const CAMPOS_RECEPCION_SIN_CAJAS_Y_NETO = CAMPOS_RECEPCION_SIN_DEVOLUCION
  .replace('        total_cajas,\n', '')
  .replace('        peso_neto_1,\n', '');
const CAMPOS_RECEPCION_SIN_DETALLE_NI_CAJAS = CAMPOS_RECEPCION_SIN_CAJAS_Y_NETO
  .replace('        detalle_lotes,\n', '');

const CAMPOS_RECEPCION_SIN_EVIDENCIA = `
        id,
        numero_recibo,
        fecha,
        creado_en,
        kilos,
        unidades,
        precio_por_kilo,
        total_monto,
        promedio_kilo_unidad,
        observaciones,
        total_cajas,
        peso_neto_1,
        entregado_por_nombre,
        recibido_por_nombre,
        cantidad_lotes,
        detalle_lotes,
        proveedores ( nombre )
      `;

const CAMPOS_RECEPCION_SIN_EVIDENCIA_NI_CAJAS = CAMPOS_RECEPCION_SIN_EVIDENCIA
  .replace('        total_cajas,\n', '')
  .replace('        peso_neto_1,\n', '');
const CAMPOS_RECEPCION_SIN_DETALLE_NI_EVIDENCIA = CAMPOS_RECEPCION_SIN_EVIDENCIA
  .replace('        detalle_lotes,\n', '');
const CAMPOS_RECEPCION_SIN_DETALLE_NI_EVIDENCIA_NI_CAJAS = CAMPOS_RECEPCION_SIN_EVIDENCIA_NI_CAJAS
  .replace('        detalle_lotes,\n', '');

const CAMPOS_RECEPCION_LEGACY = CAMPOS_RECEPCION_SIN_DETALLE_NI_EVIDENCIA
  .replace('        total_cajas,\n', '')
  .replace('        peso_neto_1,\n', '')
  .replace('        cantidad_lotes,\n', '');

export const recepcionRepository = {
  // Obtener lista de proveedores para el selector del formulario
  async obtenerProveedores() {
    return proveedoresRepository.listar({ soloActivos: true });
  },

  // Historial de recepciones, con la evidencia de cada lote
  async obtenerHistorialRecepciones({ soloHoy = false, desde, hasta } = {}) {
    const consultar = async (campos) => {
      let q = supabase
        .from('recepcion_pollo')
        .select(campos)
        .order('creado_en', { ascending: false });
      if (soloHoy) {
        q = q.eq('fecha', new Date().toISOString().split('T')[0]);
      }
      if (desde) q = q.gte('fecha', desde);
      if (hasta) q = q.lte('fecha', hasta);
      return q;
    };

    let resultado = await consultar(CAMPOS_RECEPCION_COMPLETO);

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_FASE2);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_SIN_DEVOLUCION);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_SIN_CAJAS_Y_NETO);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_SIN_DETALLE);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_SIN_DETALLE_NI_CAJAS);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_SIN_EVIDENCIA);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_SIN_EVIDENCIA_NI_CAJAS);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_SIN_DETALLE_NI_EVIDENCIA);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_SIN_DETALLE_NI_EVIDENCIA_NI_CAJAS);
    }

    if (resultado.error && esColumnaFaltante(resultado.error.message)) {
      resultado = await consultar(CAMPOS_RECEPCION_LEGACY);
    }

    if (resultado.error) throw resultado.error;
    return {
      recepciones: resultado.data || [],
    };
  },

  async obtenerRecepciones(opciones = {}) {
    const resultado = await this.obtenerHistorialRecepciones(opciones);
    return resultado.recepciones;
  },

  // Mantenido por compatibilidad con las llamadas viejas
  obtenerRecepcionesDelDia() {
    return this.obtenerRecepciones({ soloHoy: true });
  },

  // Registrar la llegada de un lote con foto y las dos firmas.
  // La base no acepta el lote si falta alguna de las tres.
  async registrarLote(datos) {
    const {
      numero_recibo, proveedor_id, kilos, unidades, precio_por_kilo,
      observaciones, firmaEntrega, firmaRecepcion, entregado_por, recibido_por,
      fotosExtra = [], fotosLote = [], cantidadLotes, detalleLotes = [], ubicacion,
    } = datos;

    if (!Array.isArray(detalleLotes) || detalleLotes.length !== Number(cantidadLotes)) {
      throw new Error('El detalle debe incluir todos los lotes indicados');
    }
    const lotesNormalizados = detalleLotes.map((lote, indice) => {
      const cajasLote = Number(lote?.cajas);
      const unidadesLote = Number(lote?.unidades);
      const kilosLote = Number(lote?.kilos);
      if (!Number.isInteger(cajasLote) || cajasLote < 1) {
        throw new Error(`Las cajas del lote ${indice + 1} deben ser un entero mayor a cero`);
      }
      if (!Number.isInteger(unidadesLote) || unidadesLote < 1) {
        throw new Error(`Las unidades del lote ${indice + 1} deben ser un entero mayor a cero`);
      }
      if (!Number.isFinite(kilosLote) || kilosLote <= 0) {
        throw new Error(`Los kilos del lote ${indice + 1} deben ser mayores a cero`);
      }
      return {
        cajas: cajasLote,
        unidades: unidadesLote,
        kilos: Number(kilosLote.toFixed(2)),
      };
    });
    const cajasTotales = lotesNormalizados.reduce((total, lote) => total + lote.cajas, 0);
    const unidadesTotales = lotesNormalizados.reduce((total, lote) => total + lote.unidades, 0);
    const kilosTotales = Number(lotesNormalizados.reduce((total, lote) => total + lote.kilos, 0).toFixed(2));
    if (unidadesTotales !== Number(unidades) || kilosTotales !== Number(kilos)) {
      throw new Error('Los totales no coinciden con la suma del detalle de los lotes');
    }
    if (Number((kilosTotales - (cajasTotales * 2)).toFixed(2)) <= 0) {
      throw new Error('El peso neto 1 debe ser mayor a cero');
    }

    if (fotosExtra.length > 14) throw new Error('Solo se permiten 14 fotos de observación');
    if (fotosLote.length < 1 || fotosLote.length > 7) {
      throw new Error('Adjunta entre 1 y 7 fotos del lote');
    }

    // Cada archivo sube a una carpeta con el numero de recibo,
    // asi despues se encuentra todo de un lote junto.
    const referencia = `lote-${numero_recibo || 'sin-numero'}-${Date.now()}`;

    let rutas;
    let rutasExtra = [];
    let rutasLote = [];
    try {
      rutas = await evidenciasRepository.subirVarias({
        firmaEntrega: firmaEntrega && { archivo: firmaEntrega, tipo: 'firma-entrega', referencia },
        firmaRecepcion: firmaRecepcion && { archivo: firmaRecepcion, tipo: 'firma-recepcion', referencia },
      });
      rutasExtra = await evidenciasRepository.subirFotosExtra(fotosExtra, referencia);
      rutasLote = await evidenciasRepository.subirFotosLote(fotosLote, referencia);
    } catch (err) {
      throw new Error('No se pudo subir la evidencia: ' + (err.message || 'revisa tu conexión'), { cause: err });
    }

    const parametros = {
      p_numero_recibo: numero_recibo,
      p_proveedor_id: proveedor_id ? Number(proveedor_id) : null,
      p_kilos: kilosTotales,
      p_unidades: unidadesTotales,
      p_precio_por_kilo: Number(precio_por_kilo),
      p_foto_url: rutasLote[0] ?? null,
      p_firma_entrega_url: rutas.firmaEntrega ?? null,
      p_firma_recepcion_url: rutas.firmaRecepcion ?? null,
      p_entregado_por: entregado_por?.trim() || null,
      p_observaciones: observaciones?.trim() || null,
      p_recibido_por: recibido_por?.trim() || null,
      p_fotos_extra: rutasExtra,
      p_cantidad_lotes: Number(cantidadLotes),
      p_fotos_lote: rutasLote,
      p_latitude: ubicacion?.lat ?? null,
      p_longitud: ubicacion?.longitude ?? null,
      p_detalle_lotes: lotesNormalizados,
    };
    const { data, error } = await supabase.rpc('registrar_lote_proveedor', parametros);

    if (error) throw error;
    return data;
  },

  async confirmarDevolucion(recepcionId, datos) {
    const { data: sesionData, error: sesionError } = await supabase.auth.getSession();
    if (sesionError) throw sesionError;
    if (!sesionData.session?.access_token) {
      throw new Error('Inicia sesión nuevamente para confirmar la devolución.');
    }

    let resultado;
    if (import.meta.env.DEV) {
      let response;
      try {
        response = await fetch(`/api/recepciones/${encodeURIComponent(recepcionId)}/devoluciones`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sesionData.session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(datos),
        });
      } catch (error) {
        throw new Error(
          'No se pudo conectar con la API local de devoluciones. Inicia el backend con "npm run dev:api".',
          { cause: error }
        );
      }

      const contenido = await response.text();
      try {
        resultado = JSON.parse(contenido);
      } catch {
        if (response.status >= 500) {
          throw new Error('No se pudo conectar con la API local de devoluciones.');
        }
        throw new Error(`La API local devolvió una respuesta inválida (HTTP ${response.status}).`);
      }

      if (!response.ok) {
        throw new Error(resultado.error || 'No se pudo guardar la devolución.');
      }
    } else {
      const { data, error } = await supabase.functions.invoke('confirmar-devolucion', {
        body: { ...datos, recepcion_id: recepcionId },
        headers: { Authorization: `Bearer ${sesionData.session.access_token}` },
      });

      if (error) {
        let mensaje = error.message || 'No se pudo guardar la devolución.';
        if (error.context instanceof Response) {
          const contenido = await error.context.text();
          try {
            const respuesta = JSON.parse(contenido);
            if (typeof respuesta.error === 'string') mensaje = respuesta.error;
          } catch {
            if (!contenido) throw new Error(mensaje);
          }
        }
        throw new Error(mensaje);
      }
      resultado = data;
    }

    if (!resultado?.devolucion) {
      throw new Error('La API no devolvió los datos de la devolución guardada.');
    }
    return resultado.devolucion;
  },

  // Ver la foto o una de las firmas del lote
  verEvidencia(ruta) {
    return evidenciasRepository.url(ruta);
  },
};
