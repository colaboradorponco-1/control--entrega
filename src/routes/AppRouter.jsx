import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import ProtectedRoute from '../components/ProtectedRoute';
import AvisosEscritorio from '../components/AvisosEscritorio';

const Login = lazy(() => import('../modules/auth/Login'));
const RecepcionPollo = lazy(() => import('../modules/planta/RecepcionPollo'));
const DashboardAdmin = lazy(() => import('../modules/admin/DashboardAdmin'));
const PedidosAdmin = lazy(() => import('../modules/admin/PedidosAdmin'));
const InventarioGeneral = lazy(() => import('../modules/inventario/InventarioGeneral'));
const GestionUsuarios = lazy(() => import('../modules/admin/GestionUsuarios'));
const GestionSucursales = lazy(() => import('../modules/admin/GestionSucursales'));
const PedidosSucursal = lazy(() => import('../modules/sucursal/PedidosSucursal'));
const DashboardSucursal = lazy(() => import('../modules/sucursal/DashboardSucursal'));
const PedidosPlanta = lazy(() => import('../modules/planta/PedidosPlanta'));
const PedidosDespachador = lazy(() => import('../modules/despacho/PedidosDespachador'));
const MisSucursalesDueno = lazy(() => import('../modules/dueno/MisSucursalesDueno'));
const DashboardDueno = lazy(() => import('../modules/dueno/DashboardDueno'));
const ReportesRosticeroDueno = lazy(() => import('../modules/dueno/ReportesRosticeroDueno'));
const GestionDuenos = lazy(() => import('../modules/admin/GestionDuenos'));
const GestionProveedores = lazy(() => import('../modules/admin/GestionProveedores'));
const GestionRutas = lazy(() => import('../modules/admin/GestionRutas'));
const RecuperarContrasena = lazy(() => import('../modules/auth/RecuperarContrasena'));
const NuevaContrasena = lazy(() => import('../modules/auth/NuevaContrasena'));
const PanelPrincipal = lazy(() => import('../modules/panel/PanelPrincipal'));
const RegistroActividad = lazy(() => import('../modules/admin/RegistroActividad'));
const PlanillaSemanal = lazy(() => import('../modules/superadmin/PlanillaSemanal'));
const CapturaPlanilla = lazy(() => import('../modules/superadmin/CapturaPlanilla'));
const GestionRevisionesDueno = lazy(() => import('../modules/admin/GestionRevisionesDueno'));
const BandejaRevisionesAyudante = lazy(() => import('../modules/admin/BandejaRevisionesAyudante'));
const ReporteRosticero = lazy(() => import('../modules/rosticero/ReporteRosticero'));
const BandejaNotificaciones = lazy(() => import('../modules/notificaciones/BandejaNotificaciones'));

function CargandoRuta() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
      <div className="animate-pulse text-sm font-semibold">Cargando...</div>
    </div>
  );
}

export default function AppRouter() {
  return (
    <BrowserRouter>
      <Suspense fallback={<CargandoRuta />}>
        {/* Avisos del escritorio para todos los roles. */}
        <AvisosEscritorio />
        <Routes>
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/recuperar-contrasena" element={<RecuperarContrasena />} />
        <Route path="/nueva-contrasena" element={<NuevaContrasena />} />
        <Route
          path="/panel"
          element={
            <ProtectedRoute>
              <PanelPrincipal />
            </ProtectedRoute>
          }
        />
        
        <Route
          path="/planta"
          element={
            <ProtectedRoute rolesPermitidos={['operador_planta']} excluirSuperadmin>
              <RecepcionPollo />
            </ProtectedRoute>
          }
        />

        <Route
          path="/recepciones-planta"
          element={
            <ProtectedRoute rolesPermitidos={['operador_planta', 'administrador', 'superadministrador', 'superadmin']}>
              <RecepcionPollo />
            </ProtectedRoute>
          }
        />

        <Route
          path="/despacho"
          element={
            <ProtectedRoute rolesPermitidos={['despachador', 'administrador']}>
              <PedidosDespachador />
            </ProtectedRoute>
          }
        />

        <Route
          path="/despacho/pedidos"
          element={
            <ProtectedRoute rolesPermitidos={['despachador', 'administrador']}>
              <PedidosDespachador />
            </ProtectedRoute>
          }
        />
        <Route
          path="/sucursal"
          element={
            <ProtectedRoute rolesPermitidos={['sucursal', 'administrador', 'superadministrador']}>
              <PedidosSucursal />
            </ProtectedRoute>
          }
        />
        <Route
          path="/sucursal/dashboard"
          element={
            <ProtectedRoute rolesPermitidos={['sucursal']}>
              <DashboardSucursal />
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin"
          element={
            <ProtectedRoute rolesPermitidos={['administrador', 'superadministrador', 'superadmin']}>
              <DashboardAdmin />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/pedidos"
          element={
            // El superadministrador entra en modo lectura: ve el
            // pedido (por ejemplo desde un aviso) pero NO lo aprueba
            // (ese boton solo le sale al rol administrador).
            <ProtectedRoute rolesPermitidos={['administrador', 'superadministrador', 'superadmin']}>
              <PedidosAdmin />
            </ProtectedRoute>
          }
        />
        <Route
          path="/inventarios-sucursales"
          element={
            <ProtectedRoute rolesPermitidos={['administrador', 'superadministrador', 'dueno', 'sucursal']}>
              <InventarioGeneral />
            </ProtectedRoute>
          }
        />

        <Route
          path="/usuarios"
          element={
            <ProtectedRoute rolesPermitidos={['administrador', 'superadministrador']}>
              <GestionUsuarios />
            </ProtectedRoute>
          }
        />

        {/* Las bandejas viejas por rol ya no son paginas: ahora hay
            UNA sola bandeja (/notificaciones). Estas rutas redirigen
            alla para que los enlaces viejos (favoritos, chats, etc.)
            no se rompan. */}
        <Route path="/avisos" element={<Navigate to="/notificaciones" replace />} />
        <Route path="/despacho/avisos" element={<Navigate to="/notificaciones" replace />} />
        <Route path="/sucursal/avisos" element={<Navigate to="/notificaciones" replace />} />
        <Route path="/mis-sucursales/avisos" element={<Navigate to="/notificaciones" replace />} />

        <Route
          path="/notificaciones"
          element={
            <ProtectedRoute>
              <BandejaNotificaciones />
            </ProtectedRoute>
          }
        />

        <Route
          path="/sucursales"
          element={
            <ProtectedRoute rolesPermitidos={['administrador', 'superadministrador']}>
              <GestionSucursales />
            </ProtectedRoute>
          }
        />

        <Route
          path="/duenos"
          element={
            <ProtectedRoute rolesPermitidos={['administrador', 'superadministrador']}>
              <GestionDuenos />
            </ProtectedRoute>
          }
        />

        <Route
          path="/proveedores"
          element={
            <ProtectedRoute rolesPermitidos={['administrador', 'superadministrador']}>
              <GestionProveedores />
            </ProtectedRoute>
          }
        />

        <Route
          path="/rutas"
          element={
            <ProtectedRoute rolesPermitidos={['superadministrador']}>
              <GestionRutas />
            </ProtectedRoute>
          }
        />

        <Route
          path="/mis-sucursales"
          element={
            <ProtectedRoute rolesPermitidos={['dueno', 'administrador']}>
              <MisSucursalesDueno />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dueno/dashboard"
          element={
            <ProtectedRoute rolesPermitidos={['dueno']}>
              <DashboardDueno />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dueno/reportes-rosticero"
          element={
            <ProtectedRoute rolesPermitidos={['dueno']}>
              <ReportesRosticeroDueno />
            </ProtectedRoute>
          }
        />

        <Route path="/sucursal/pedidos" element={<Navigate to="/sucursal" replace />} />

        <Route
          path="/planta/pedidos"
          element={
            <ProtectedRoute rolesPermitidos={['operador_planta']} excluirSuperadmin>
              <PedidosPlanta />
            </ProtectedRoute>
          }
        />

        <Route
          path="/auditoria"
          element={
            <ProtectedRoute rolesPermitidos={['administrador', 'superadministrador']}>
              <RegistroActividad />
            </ProtectedRoute>
          }
        />
        
        <Route
          path="/planilla"
          element={
            <ProtectedRoute rolesPermitidos={['superadministrador']}>
              <PlanillaSemanal />
            </ProtectedRoute>
          }
        />
        <Route
          path="/planilla/captura"
          element={
            <ProtectedRoute rolesPermitidos={['superadministrador']}>
              <CapturaPlanilla />
            </ProtectedRoute>
          }
        />

        <Route
          path="/revisiones-dueno"
          element={
            <ProtectedRoute rolesPermitidos={['superadministrador']}>
              <GestionRevisionesDueno />
            </ProtectedRoute>
          }
        />
        <Route
          path="/ayudante/revisiones"
          element={
            <ProtectedRoute rolesPermitidos={['ayudante']}>
              <BandejaRevisionesAyudante />
            </ProtectedRoute>
          }
        />
        <Route
          path="/rosticero"
          element={
            <ProtectedRoute rolesPermitidos={['rosticero', 'administrador', 'superadministrador']}>
              <ReporteRosticero />
            </ProtectedRoute>
          }
        />

        <Route path="*" element={<Navigate to="/panel" replace />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}