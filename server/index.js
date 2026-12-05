import { createClient } from '@supabase/supabase-js';
import express from 'express';
import process from 'node:process';
import { calcularDevolucion, ErrorDevolucion } from './devoluciones.js';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || '127.0.0.1';
const hostsLocales = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Configura SUPABASE_URL y SUPABASE_ANON_KEY para iniciar la API.');
}

let supabaseHost;
try {
  supabaseHost = new URL(supabaseUrl).hostname.toLowerCase();
} catch {
  throw new Error('SUPABASE_URL no contiene una URL válida.');
}

const supabaseEsLocal = hostsLocales.has(supabaseHost);
const apiEsProduccion = process.env.NODE_ENV === 'production';
if (apiEsProduccion === supabaseEsLocal) {
  throw new Error(
    apiEsProduccion
      ? 'La API de producción no puede conectarse a Supabase local.'
      : 'La API local no puede conectarse a Supabase remoto.'
  );
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/recepciones/:id/devoluciones', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: 'El identificador del recibo no es válido.' });
    return;
  }

  const token = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    res.status(401).json({ error: 'Inicia sesión para confirmar la devolución.' });
    return;
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  try {
    const { data: usuarioData, error: authError } = await supabase.auth.getUser(token);
    if (authError || !usuarioData.user) {
      res.status(401).json({ error: 'La sesión ya no es válida. Vuelve a iniciar sesión.' });
      return;
    }

    const { data: rol, error: rolError } = await supabase.rpc('get_user_rol');
    if (rolError) {
      console.error('No se pudo verificar el rol para gestionar devoluciones:', rolError.message);
      res.status(503).json({ error: 'No se pudo verificar el permiso para gestionar devoluciones.' });
      return;
    }
    if (!['operador_planta', 'administrador'].includes(rol)) {
      res.status(403).json({ error: 'No tienes permiso para confirmar devoluciones.' });
      return;
    }

    const { data: recepcion, error: recepcionError } = await supabase
      .from('recepcion_pollo')
      .select('id, unidades, kilos, total_cajas, peso_neto_1, precio_por_kilo')
      .eq('id', id)
      .maybeSingle();

    if (recepcionError) {
      console.error('No se pudo leer el recibo para la devolución:', recepcionError.message);
      res.status(503).json({ error: 'No se pudo consultar el recibo. Verifica que la migración esté aplicada.' });
      return;
    }
    if (!recepcion) {
      res.status(404).json({ error: 'No se encontró el recibo.' });
      return;
    }

    let calculo;
    try {
      calculo = calcularDevolucion(recepcion, req.body || {});
    } catch (error) {
      if (error instanceof ErrorDevolucion) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      throw error;
    }

    const { data: devolucion, error: rpcError } = await supabase.rpc(
      'confirmar_devolucion_recepcion',
      {
        p_recepcion_id: id,
        p_modo: calculo.estado_devolucion,
        p_unidades_devueltas: calculo.unidades_devueltas,
        p_kilos_devueltos: calculo.kilos_devueltos,
        p_cajas_devueltas: calculo.cajas_devueltas,
      }
    );

    if (rpcError) {
      const mensaje = rpcError.message || '';
      if (rpcError.code === 'PGRST202' || mensaje.includes('confirmar_devolucion_recepcion')) {
        res.status(503).json({ error: 'Falta aplicar la migración SQL de Gestión de Devoluciones.' });
        return;
      }
      if (/ya fue confirmada/i.test(mensaje)) {
        res.status(409).json({ error: mensaje });
        return;
      }
      if (rpcError.code === 'P0001') {
        res.status(422).json({ error: mensaje });
        return;
      }
      console.error('No se pudo guardar la devolución:', mensaje);
      res.status(500).json({ error: 'No se pudo guardar la devolución. Intenta nuevamente.' });
      return;
    }

    const camposFinales = ['peso_neto_1', 'peso_neto_2', 'peso_neto_final', 'monto_final'];
    if (!devolucion || camposFinales.some((campo) => devolucion[campo] == null)) {
      res.status(503).json({ error: 'Falta aplicar la migración SQL de Peso Neto Final (Fase 3).' });
      return;
    }

    const diferenciaCalculo = camposFinales.some((campo) => (
      Number(devolucion[campo]).toFixed(2) !== Number(calculo[campo]).toFixed(2)
    ));
    if (diferenciaCalculo) {
      console.error('El cierre de devolución no coincide con los cálculos verificados por la API.');
      res.status(500).json({ error: 'No se pudo verificar el cálculo final del peso y el monto.' });
      return;
    }

    res.json({ devolucion });
  } catch (error) {
    console.error('Error en el endpoint de devoluciones:', error);
    res.status(500).json({ error: 'Ocurrió un error inesperado al guardar la devolución.' });
  }
});

app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta de API no encontrada.' });
});

app.use((error, _req, res, _next) => {
  console.error('Error procesando una solicitud de la API:', error);
  res.status(error.status || 500).json({ error: 'No se pudo procesar la solicitud.' });
});

app.listen(port, host, () => {
  console.log(`API de devoluciones escuchando en http://${host}:${port}`);
});
