import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { authRepository } from '../../repositories/AuthRepository';
import AvatarUsuario from '../../components/AvatarUsuario';
import InstalarAplicacion from '../../components/InstalarAplicacion';
import EditarPerfil from '../perfil/EditarPerfil';
import {
  AlertTriangle, ArrowRight, Bell, Boxes, Crown, FileSpreadsheet, FileText, History, LayoutDashboard,
  DollarSign, LogOut, MapPin, Moon, PackageCheck, Route, ShieldCheck, ShoppingCart, Store, Sun, TrendingUp,
  Truck, UserCog, Users, Warehouse, ClipboardList,
} from 'lucide-react';

const PANELES_POR_ROL = {
  superadministrador: {
    titulo: 'Panel de Superadministrador',
    responsabilidad: 'Gestiona sucursales, dueños y usuarios, consulta pedidos y reportes, administra las planillas semanales y supervisa la actividad del sistema.',
    accesos: [
      { titulo: 'Resumen administrativo', detalle: 'Indicadores, inventario y seguimiento general.', ruta: '/admin', icono: ShieldCheck },
      { titulo: 'Recepciones de planta', detalle: 'Consulta e imprime los comprobantes de ingresos de pollo.', ruta: '/recepciones-planta', icono: Warehouse },
      { titulo: 'Notificaciones', detalle: 'Todos tus avisos en una sola bandeja: pedidos, recepciones, reportes y revisiones.', ruta: '/notificaciones', icono: Bell },
      { titulo: 'Inventarios diarios', detalle: 'Consulta y archiva registros diarios de las sucursales.', ruta: '/inventarios-sucursales', icono: Boxes },
      { titulo: 'Planilla de ventas', detalle: 'Ventas por sucursal, inventario y costos de la semana.', ruta: '/planilla', icono: FileSpreadsheet },
      { titulo: 'Administrar usuarios', detalle: 'Gestiona todos los usuarios excepto la cuenta única de superadministrador.', ruta: '/usuarios', icono: Users },
      { titulo: 'Consultar pedidos', detalle: 'Supervisa los pedidos y su avance; no los crea, aprueba ni modifica.', ruta: '/sucursal', icono: ShoppingCart },
      { titulo: 'Sucursales', detalle: 'Crea, edita y elimina sucursales.', ruta: '/sucursales', icono: MapPin },
      { titulo: 'Rutas de reparto', detalle: 'Administra rutas, repartidores y paradas.', ruta: '/rutas', icono: Route },
      { titulo: 'Dueños', detalle: 'Administra dueños y sus sucursales.', ruta: '/duenos', icono: Crown },
      { titulo: 'Proveedores', detalle: 'Crea, edita, activa, desactiva y elimina proveedores.', ruta: '/proveedores', icono: Truck },
      { titulo: 'Revisiones y Multas', detalle: 'Crea registros, asigna un ayudante y consulta su envío al dueño.', ruta: '/revisiones-dueno', icono: FileText },
      { titulo: 'Recargo fuera de horario', detalle: 'Configura la tarifa por minuto y el cierre de pedidos tardíos.', ruta: '/superadmin/configuracion-multas', icono: DollarSign },
      { titulo: 'Reporte Rosticero', detalle: 'Reportes diarios de pollos rostizados.', ruta: '/rosticero', icono: ClipboardList },
      { titulo: 'Auditoría', detalle: 'Consulta el registro de actividad del sistema.', ruta: '/auditoria', icono: FileText },
    ],
  },
  administrador: {
    titulo: 'Panel de Administrador',
    responsabilidad: 'Administra la operación general, aprueba pedidos y gestiona sucursales, dueños y usuarios operativos.',
    accesos: [
      { titulo: 'Resumen administrativo', detalle: 'Indicadores, inventario y seguimiento general.', ruta: '/admin', icono: ShieldCheck },
      { titulo: 'Recepciones de planta', detalle: 'Consulta e imprime los comprobantes de ingresos de pollo.', ruta: '/recepciones-planta', icono: Warehouse },
      { titulo: 'Inventarios diarios', detalle: 'Consulta y archiva registros diarios de las sucursales.', ruta: '/inventarios-sucursales', icono: Boxes },
      { titulo: 'Notificaciones', detalle: 'Todos tus avisos en una sola bandeja: pedidos, recepciones, reportes y revisiones.', ruta: '/notificaciones', icono: Bell },
      { titulo: 'Aprobar pedidos', detalle: 'Revisa y aprueba solicitudes de las sucursales; no crea pedidos.', ruta: '/sucursal', icono: ShoppingCart },
      { titulo: 'Usuarios', detalle: 'Gestiona usuarios operativos y de sucursal.', ruta: '/usuarios', icono: Users },
      { titulo: 'Sucursales', detalle: 'Consulta y organiza sucursales.', ruta: '/sucursales', icono: MapPin },
      { titulo: 'Dueños', detalle: 'Administra dueños y sus sucursales.', ruta: '/duenos', icono: Crown },
      { titulo: 'Proveedores', detalle: 'Crea, edita, activa, desactiva y elimina proveedores.', ruta: '/proveedores', icono: Truck },
      { titulo: 'Reporte Rosticero', detalle: 'Reportes diarios de pollos rostizados.', ruta: '/rosticero', icono: ClipboardList },
      { titulo: 'Auditoría', detalle: 'Consulta el registro de actividad del sistema.', ruta: '/auditoria', icono: FileText },
    ],
  },
  operador_planta: {
    titulo: 'Panel de Planta',
    responsabilidad: 'Registra la recepción de pollo y prepara los pedidos aprobados; marca cuándo están listos para despacho.',
    accesos: [
      { titulo: 'Recepción de pollo', detalle: 'Registra el ingreso de producto e inventario.', ruta: '/planta', icono: Warehouse },
      { titulo: 'Preparar pedidos', detalle: 'Inicia la preparación y marca pedidos listos.', ruta: '/planta/pedidos', icono: PackageCheck },
    ],
  },
  despachador: {
    titulo: 'Panel de Despacho',
    responsabilidad: 'Revisa los pedidos listos asignados, los recoge y comparte el seguimiento GPS durante la entrega.',
    accesos: [
      { titulo: 'Pedidos para recoger', detalle: 'Marca la recogida e inicia el seguimiento del recorrido.', ruta: '/despacho', icono: Truck },
      { titulo: 'Notificaciones', detalle: 'Avisos de recepciones y pedidos en una sola bandeja.', ruta: '/notificaciones', icono: Bell },
      { titulo: 'Recibos de recepción', detalle: 'Consulta e imprime los comprobantes de recepción de todas las sucursales.', ruta: '/notificaciones?filtro=recepciones', icono: FileText },
    ],
  },
  sucursal: {
    titulo: 'Panel de Sucursal',
    responsabilidad: 'Consulta el avance de los pedidos de su sucursal, confirma la recepción de las entregas y reporta novedades.',
    accesos: [
      { titulo: 'Dashboard', detalle: 'Revisa el resumen de pedidos, entregas e inventario de hoy.', ruta: '/sucursal/dashboard', icono: LayoutDashboard },
      { titulo: 'Pedidos', detalle: 'Consulta los pedidos activos y gestiona sus recepciones.', ruta: '/sucursal', icono: ShoppingCart },
      { titulo: 'Historial de pedidos', detalle: 'Busca pedidos entregados, cancelados o rechazados.', ruta: '/sucursal?vista=historial', icono: History },
      { titulo: 'Entregas sin pedido', detalle: 'Registra y consulta entregas directas.', ruta: '/sucursal?vista=entregas', icono: Store },
      { titulo: 'Inventario diario', detalle: 'Registra y consulta el inventario de pollo crudo del día.', ruta: '/sucursal?vista=inventario', icono: Boxes },
      { titulo: 'Ventas diarias', detalle: 'Registra y consulta las ventas del día.', ruta: '/sucursal?vista=ventas', icono: TrendingUp },
      { titulo: 'Inventario general', detalle: 'Consulta el inventario de la sucursal.', ruta: '/inventarios-sucursales', icono: Boxes },
      { titulo: 'Notificaciones', detalle: 'Avisos de tus pedidos y recepciones en una sola bandeja.', ruta: '/notificaciones', icono: Bell },
    ],
  },
  dueno: {
    titulo: 'Panel de Dueño',
    responsabilidad: 'Consulta el rendimiento de sus sucursales desde el dashboard y gestiona sus pedidos desde una sección independiente.',
    accesos: [
      { titulo: 'Dashboard', detalle: 'Filtra ventas, pedidos e inventario por fecha, mes, año y sucursal.', ruta: '/dueno/dashboard', icono: LayoutDashboard },
      { titulo: 'Mis sucursales y pedidos', detalle: 'Consulta sucursales, solicita pedidos y sigue su avance.', ruta: '/mis-sucursales', icono: Crown },
      { titulo: 'Reportes de rosticero', detalle: 'Consulta los reportes detallados de tus sucursales.', ruta: '/dueno/reportes-rosticero', icono: ClipboardList },
      { titulo: 'Inventarios diarios', detalle: 'Consulta los registros diarios de tus sucursales.', ruta: '/inventarios-sucursales', icono: Boxes },
      { titulo: 'Notificaciones', detalle: 'Avisos de tus sucursales, reportes y revisiones en una sola bandeja.', ruta: '/notificaciones', icono: Bell },
    ],
  },
  rosticero: {
    titulo: 'Panel de Rosticero',
    responsabilidad: 'Registra el reporte diario de pollos rostizados por sucursal.',
    accesos: [
      { titulo: 'Reporte diario', detalle: 'Registra el inventario y ventas de pollos del día.', ruta: '/rosticero', icono: ClipboardList },
    ],
  },
  ayudante: {
    titulo: 'Panel de Ayudante',
    responsabilidad: 'Procesa los registros que te asigna el superadministrador y agrega únicamente la evidencia para enviarlos al dueño.',
    accesos: [
      { titulo: 'Revisiones asignadas', detalle: 'Agrega un video o su URL a cada registro pendiente.', ruta: '/ayudante/revisiones', icono: FileText },
      { titulo: 'Notificaciones', detalle: 'Avisos de las revisiones que te asignan, en una sola bandeja.', ruta: '/notificaciones', icono: Bell },
    ],
  },
};

export default function PanelPrincipal() {
  const { perfil } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [editandoPerfil, setEditandoPerfil] = useState(false);
  const rolPerfil = perfil?.roles?.nombre;
  const rolNormalizado = rolPerfil === 'superadmin' ? 'superadministrador' : rolPerfil;
  const panel = PANELES_POR_ROL[rolNormalizado];
  const rolLabel = perfil?.roles?.nombre?.replaceAll('_', ' ') || 'Usuario';

  const card = darkMode ? 'border-slate-800 bg-slate-900' : 'border-gray-200 bg-white';
  const muted = darkMode ? 'text-slate-400' : 'text-gray-500';
  const strong = darkMode ? 'text-white' : 'text-gray-900';

  return (
    <main className={`min-h-screen px-4 py-6 md:px-8 md:py-10 ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-gray-100 text-gray-900'}`}>
      <div className="mx-auto max-w-6xl">
        <header className={`mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 shadow ${card}`}>
          <div className="flex items-center gap-4">
            <AvatarUsuario perfil={perfil} size={56} />
            <div>
              <p className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-500">
                {perfil?.roles?.nombre === 'superadministrador' ? <Crown size={16} /> : <ShieldCheck size={16} />}
                {rolLabel}
              </p>
              <h1 className={`text-2xl font-black md:text-3xl ${strong}`}>
                {panel?.titulo || 'Panel principal'}
              </h1>
              <p className={`mt-1 text-sm ${muted}`}>Bienvenido, {perfil?.nombre_completo || 'usuario'}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <InstalarAplicacion darkMode={darkMode} />
            <button
              type="button"
              onClick={() => setEditandoPerfil(true)}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                darkMode
                  ? 'border-slate-700 text-amber-400 hover:bg-slate-800'
                  : 'border-gray-300 text-amber-600 hover:bg-gray-50'
              }`}
            >
              <UserCog size={16} /> Editar perfil
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className={`rounded-xl border p-2.5 ${darkMode ? 'border-slate-700 text-amber-400' : 'border-gray-300 text-amber-600'}`}
              aria-label="Cambiar tema"
            >
              {darkMode ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              type="button"
              onClick={() => authRepository.logout()}
              className="flex items-center gap-2 rounded-xl border border-red-800/50 bg-red-950/50 px-3 py-2.5 text-sm font-semibold text-red-300"
            >
              <LogOut size={16} /> Salir
            </button>
          </div>
        </header>

        <section className={`mb-6 rounded-2xl border p-5 ${card}`}>
          <h2 className={`font-bold ${strong}`}>Responsabilidades de tu panel</h2>
          <p className={`mt-2 text-sm leading-6 ${muted}`}>
            {panel?.responsabilidad || 'No se encontró una configuración de panel para este rol. Contacta al administrador.'}
          </p>
        </section>

        {rolNormalizado === 'sucursal' && (
          <div className="mb-4">
            <button
              type="button"
              onClick={() => navigate('/sucursal?emergencia=1')}
              className="inline-flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm font-bold text-red-600 transition hover:bg-red-500/20 dark:text-red-400"
            >
              <AlertTriangle size={17} /> Pedido de emergencia
            </button>
          </div>
        )}

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(panel?.accesos || []).map(({ titulo, detalle, ruta, icono: Icono }) => (
            <button
              key={ruta}
              type="button"
              onClick={() => navigate(ruta)}
              className={`group flex min-h-40 flex-col items-start rounded-2xl border p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-amber-500/50 hover:shadow-lg ${card}`}
            >
              <span className="mb-4 rounded-xl border border-amber-500/20 bg-amber-500/10 p-2.5 text-amber-500">
                <Icono size={20} />
              </span>
              <span className={`flex w-full items-center justify-between gap-2 font-bold ${strong}`}>
                {titulo}
                <ArrowRight size={16} className="shrink-0 text-amber-500 transition group-hover:translate-x-1" />
              </span>
              <span className={`mt-1 text-sm ${muted}`}>{detalle}</span>
            </button>
          ))}
        </section>
      </div>

      <EditarPerfil abierto={editandoPerfil} onCerrar={() => setEditandoPerfil(false)} />
    </main>
  );
}
