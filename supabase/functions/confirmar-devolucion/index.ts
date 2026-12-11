import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { calcularDevolucion, ErrorDevolucion } from '../_shared/devoluciones.js'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return reply({ error: 'Método no permitido.' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const authorization = request.headers.get('Authorization')
  if (!supabaseUrl || !anonKey) {
    console.error('Faltan SUPABASE_URL o SUPABASE_ANON_KEY en la Edge Function.')
    return reply({ error: 'La API de devoluciones no está configurada.' }, 500)
  }
  if (!authorization) return reply({ error: 'Inicia sesión para confirmar la devolución.' }, 401)

  let body: Record<string, unknown>
  try {
    const parsedBody: unknown = await request.json()
    if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
      return reply({ error: 'Los datos de la devolución no son válidos.' }, 400)
    }
    body = parsedBody as Record<string, unknown>
  } catch {
    return reply({ error: 'La solicitud no contiene JSON válido.' }, 400)
  }

  const recepcionId = Number(body.recepcion_id)
  if (!Number.isSafeInteger(recepcionId) || recepcionId < 1) {
    return reply({ error: 'El identificador del recibo no es válido.' }, 400)
  }
  const fotosDevolucion = body.fotos_devolucion ?? []
  if (
    !Array.isArray(fotosDevolucion)
    || fotosDevolucion.length > 4
    || fotosDevolucion.some((foto: unknown) => typeof foto !== 'string')
  ) {
    return reply({ error: 'Adjunta como máximo 4 fotos válidas de devolución.' }, 400)
  }

  const supabase = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: authorization } },
  })

  try {
    const { data: usuarioData, error: authError } = await supabase.auth.getUser()
    if (authError || !usuarioData.user) {
      return reply({ error: 'La sesión ya no es válida. Vuelve a iniciar sesión.' }, 401)
    }

    const { data: rol, error: rolError } = await supabase.rpc('get_user_rol')
    if (rolError) {
      console.error('No se pudo verificar el rol para gestionar devoluciones:', rolError.message)
      return reply({ error: 'No se pudo verificar el permiso para gestionar devoluciones.' }, 503)
    }
    if (!['operador_planta', 'administrador'].includes(rol)) {
      return reply({ error: 'No tienes permiso para confirmar devoluciones.' }, 403)
    }

    const { data: recepcion, error: recepcionError } = await supabase
      .from('recepcion_pollo')
      .select('id, unidades, kilos, total_cajas, peso_neto_1, precio_por_kilo')
      .eq('id', recepcionId)
      .maybeSingle()

    if (recepcionError) {
      console.error('No se pudo leer el recibo para la devolución:', recepcionError.message)
      return reply({ error: 'No se pudo consultar el recibo. Verifica que la migración esté aplicada.' }, 503)
    }
    if (!recepcion) return reply({ error: 'No se encontró el recibo.' }, 404)

    let calculo
    try {
      calculo = calcularDevolucion(recepcion, body)
    } catch (error) {
      if (error instanceof ErrorDevolucion) {
        return reply({ error: error.message }, error.status)
      }
      throw error
    }

    const { data: devolucion, error: rpcError } = await supabase.rpc(
      'confirmar_devolucion_recepcion',
      {
        p_recepcion_id: recepcionId,
        p_modo: calculo.estado_devolucion,
        p_unidades_devueltas: calculo.unidades_devueltas,
        p_kilos_devueltos: calculo.kilos_devueltos,
        p_cajas_devueltas: calculo.cajas_devueltas,
        p_fotos_devolucion: fotosDevolucion,
      }
    )

    if (rpcError) {
      const mensaje = rpcError.message || ''
      if (rpcError.code === 'PGRST202' || mensaje.includes('confirmar_devolucion_recepcion')) {
        return reply({ error: 'Falta aplicar la migración SQL de Gestión de Devoluciones.' }, 503)
      }
      if (/ya fue confirmada/i.test(mensaje)) return reply({ error: mensaje }, 409)
      if (rpcError.code === 'P0001') return reply({ error: mensaje }, 422)
      console.error('No se pudo guardar la devolución:', mensaje)
      return reply({ error: 'No se pudo guardar la devolución. Intenta nuevamente.' }, 500)
    }

    const camposFinales = ['peso_neto_1', 'peso_neto_2', 'peso_neto_final', 'monto_final'] as const
    if (!devolucion || camposFinales.some((campo) => devolucion[campo] == null)) {
      return reply({ error: 'Falta aplicar la migración SQL de Peso Neto Final (Fase 3).' }, 503)
    }

    const diferenciaCalculo = camposFinales.some((campo) => (
      Number(devolucion[campo]).toFixed(2) !== Number(calculo[campo]).toFixed(2)
    ))
    if (diferenciaCalculo) {
      console.error('El cierre de devolución no coincide con los cálculos verificados por la API.')
      return reply({ error: 'No se pudo verificar el cálculo final del peso y el monto.' }, 500)
    }

    return reply({ devolucion })
  } catch (error) {
    console.error('Error en la Edge Function de devoluciones:', error)
    return reply({ error: 'Ocurrió un error inesperado al guardar la devolución.' }, 500)
  }
})
