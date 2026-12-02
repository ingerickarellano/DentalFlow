import React, { useState, useEffect } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { supabase } from './lib/supabase';
import { useDialogos } from './components/ui/Dialogos';
import CierreSesionInactividad, {
  marcarActividad,
  limpiarActividad,
  sesionVencidaPorInactividad,
  cerrarSesionPorInactividad,
  hayCierrePorInactividad,
  consumirAvisoCierre,
  MINUTOS_INACTIVIDAD,
} from './components/ui/CierreSesionInactividad';

// Importar componentes
import LandingPage from './components/LandingPage';
import Login from './components/Login';
import Registro from './components/Registro';
import RecuperacionCuenta from './components/RecuperacionCuenta';
import Dashboard from './components/Dashboard';
import CrearTrabajo from './components/CrearTrabajo';
import GestionClinicas from './components/GestionClinicas';
import GestionDentistas from './components/GestionDentistas';
import GestionLaboratoristas from './components/GestionLaboratoristas';
import GestionServicios from './components/GestionServicios';
import GestionTrabajos from './components/GestionTrabajos';
import GestionPrecios from './components/GestionPrecios';
import OpcionesCuenta from './components/OpcionesCuenta';
import Reportes from './components/Reportes';
import AdminPanel from './components/AdminPanel';
import QREntrega from './components/QREntrega';
import MiMembresia from './components/MiMembresia';
import ControlPagosManual from './components/ControlPagosManual';
import OrdenesLista from './pages/OrdenesLista';
import OrdenFormulario from './pages/OrdenFormulario';

interface User {
  id: string;
  email: string;
  nombre: string;
  rol: string;
  laboratorio?: string;
  telefono?: string;
}

// ============================================
// ✅ PROTECTED ROUTE — DEFINIDO FUERA DE App
// ============================================
const ProtectedRoute = ({
  children,
  allowedRoles = ['super_admin', 'admin', 'cliente', 'laboratorista'],
}: {
  children: React.ReactNode;
  allowedRoles?: string[];
}) => {
  const [cargando, setCargando] = useState(true);
  const [usuario, setUsuario] = useState<User | null>(null);
  const [rol, setRol] = useState<string | null>(null);

  useEffect(() => {
    const verificarUsuario = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setCargando(false);
        return;
      }

      const { data: perfil } = await supabase
        .from('perfiles_usuarios')
        .select('rol, laboratorio, telefono')
        .eq('id', user.id)
        .single();

      const userData: User = {
        id: user.id,
        email: user.email!,
        nombre: user.user_metadata?.nombre || user.email!.split('@')[0],
        rol: perfil?.rol || user.user_metadata?.rol || 'admin',
        laboratorio: perfil?.laboratorio || user.user_metadata?.laboratorio,
        telefono: perfil?.telefono || user.user_metadata?.telefono,
      };
      setUsuario(userData);
      setRol(userData.rol);
      setCargando(false);
    };
    verificarUsuario();
  }, []);

  if (cargando) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        Cargando...
      </div>
    );
  }

  if (!usuario) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(rol || '')) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
};

// ============================================
// APP PRINCIPAL
// ============================================
const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authListenerSet, setAuthListenerSet] = useState(false);
  const navigate = useNavigate();
  const { avisar } = useDialogos();

  // ============================================
  // 0. REGISTRO DE ACTIVIDAD PARA EL CIERRE POR INACTIVIDAD
  //    Al iniciar sesión el reloj parte de cero; al cerrarla se borra.
  //    Supabase también emite SIGNED_IN al recuperar la sesión guardada o al
  //    volver a la pestaña: si el registro ya está vencido NO se renueva,
  //    para que el cierre por inactividad se aplique igual.
  // ============================================
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' && !sesionVencidaPorInactividad()) marcarActividad();
      if (event === 'SIGNED_OUT') limpiarActividad();
    });
    return () => subscription.unsubscribe();
  }, []);

  // Aviso después de un cierre por inactividad (se muestra en la pantalla siguiente)
  useEffect(() => {
    if (!loading && consumirAvisoCierre()) {
      avisar(`Tu sesión se cerró tras ${MINUTOS_INACTIVIDAD} minutos sin actividad. Vuelve a iniciar sesión.`, 'info');
    }
  }, [loading, avisar]);

  // ============================================
  // 1. INICIALIZACIÓN DE SESIÓN
  // ============================================
  useEffect(() => {
    const initializeAuth = async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) throw error;

        // Navegador cerrado o pestaña abandonada por más del límite: cerrar la sesión
        if (session?.user && sesionVencidaPorInactividad()) {
          await cerrarSesionPorInactividad();
          return;
        }

        if (session?.user) {
          const { data: perfil } = await supabase
            .from('perfiles_usuarios')
            .select('rol, laboratorio, telefono')
            .eq('id', session.user.id)
            .single();

          const userData: User = {
            id: session.user.id,
            email: session.user.email!,
            nombre: session.user.user_metadata?.nombre || session.user.email!.split('@')[0],
            rol: perfil?.rol || session.user.user_metadata?.rol || 'admin',
            laboratorio: perfil?.laboratorio || session.user.user_metadata?.laboratorio,
            telefono: perfil?.telefono || session.user.user_metadata?.telefono,
          };
          setCurrentUser(userData);

          const currentPath = window.location.pathname;
          if (['/login', '/registro', '/recuperacion'].includes(currentPath)) {
            navigate('/dashboard');
          }
        }
      } catch (error) {
        console.error('Error inicializando:', error);
      } finally {
        setLoading(false);
      }
    };

    initializeAuth();
  }, [navigate]);

  // ============================================
  // 2. LISTENER DE AUTENTICACIÓN
  // ============================================
  useEffect(() => {
    if (authListenerSet || loading) return;

    setAuthListenerSet(true);
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') return;

        if (event === 'SIGNED_IN' && session?.user) {
          const { data: perfil } = await supabase
            .from('perfiles_usuarios')
            .select('rol, laboratorio, telefono')
            .eq('id', session.user.id)
            .single();

          const userData: User = {
            id: session.user.id,
            email: session.user.email!,
            nombre: session.user.user_metadata?.nombre || session.user.email!.split('@')[0],
            rol: perfil?.rol || session.user.user_metadata?.rol || 'admin',
            laboratorio: perfil?.laboratorio || session.user.user_metadata?.laboratorio,
            telefono: perfil?.telefono || session.user.user_metadata?.telefono,
          };
          setCurrentUser(userData);

          const currentPath = window.location.pathname;
          if (['/login', '/registro', '/recuperacion'].includes(currentPath)) {
            navigate('/dashboard');
          }
        }

        if (event === 'SIGNED_OUT') {
          console.log('🔒 Logout detectado - Redirigiendo al Landing Page');
          setCurrentUser(null);
          // Cierre por inactividad: directo al login; cierre manual: a la página de inicio
          window.location.href = hayCierrePorInactividad() ? '/login' : '/';
          return;
        }
      }
    );

    return () => subscription.unsubscribe();
  }, [loading, authListenerSet, navigate]);

  // ============================================
  // 3. LOGOUT
  // ============================================
  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
    } catch (error) {
      console.error('Error en logout:', error);
      throw error;
    }
  };

  // ============================================
  // 4. LOADER INICIAL
  // ============================================
  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', backgroundColor: '#f8fafc' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>🦷</div>
          <div style={{ width: '40px', height: '40px', border: '4px solid #3b82f6', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto' }} />
          <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
        </div>
      </div>
    );
  }

  // ============================================
  // 5. RUTAS
  // ============================================
  return (
    <>
    <CierreSesionInactividad activo={!!currentUser} />
    <Routes>
      {/* Públicas */}
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={currentUser ? <Navigate to="/dashboard" replace /> : <Login />} />
      <Route path="/registro" element={currentUser ? <Navigate to="/dashboard" replace /> : <Registro onBack={() => navigate('/')} />} />
      <Route path="/recuperacion" element={currentUser ? <Navigate to="/dashboard" replace /> : <RecuperacionCuenta onBack={() => navigate('/login')} />} />

      {/* Dashboard según rol */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            {/* Un solo Dashboard: muestra los módulos según el rol */}
            <Dashboard user={currentUser!} onLogout={handleLogout} />
          </ProtectedRoute>
        }
      />

      {/* Mi Membresía */}
      <Route
        path="/mi-membresia"
        element={
          <ProtectedRoute allowedRoles={['admin', 'cliente']}>
            <MiMembresia />
          </ProtectedRoute>
        }
      />

      {/* Módulos protegidos existentes */}
      <Route path="/crear-trabajo" element={<ProtectedRoute allowedRoles={['admin', 'cliente', 'laboratorista']}><CrearTrabajo onBack={() => navigate('/dashboard')} /></ProtectedRoute>} />
      <Route path="/clinicas" element={<ProtectedRoute allowedRoles={['admin', 'cliente', 'laboratorista']}><GestionClinicas /></ProtectedRoute>} />
      <Route path="/dentistas" element={<ProtectedRoute allowedRoles={['admin', 'cliente', 'laboratorista']}><GestionDentistas /></ProtectedRoute>} />
      <Route path="/laboratoristas" element={<ProtectedRoute allowedRoles={['admin', 'cliente']}><GestionLaboratoristas onBack={() => navigate('/dashboard')} /></ProtectedRoute>} />
      <Route path="/control-pagos" element={<ProtectedRoute allowedRoles={['super_admin']}><ControlPagosManual /></ProtectedRoute>} />
      <Route path="/servicios" element={<ProtectedRoute allowedRoles={['admin', 'cliente']}><GestionServicios /></ProtectedRoute>} />
      <Route path="/trabajos" element={<ProtectedRoute allowedRoles={['admin', 'cliente', 'laboratorista']}><GestionTrabajos /></ProtectedRoute>} />
      <Route path="/precios" element={<ProtectedRoute allowedRoles={['admin', 'cliente']}><GestionPrecios /></ProtectedRoute>} />
      <Route path="/configuracion" element={<ProtectedRoute allowedRoles={['admin', 'cliente']}><OpcionesCuenta onBack={() => navigate('/dashboard')} /></ProtectedRoute>} />
      <Route path="/reportes" element={<ProtectedRoute allowedRoles={['admin', 'cliente']}><Reportes onBack={() => navigate('/dashboard')} /></ProtectedRoute>} />
      <Route path="/admin" element={<ProtectedRoute allowedRoles={['super_admin']}><AdminPanel onBack={() => navigate('/dashboard')} /></ProtectedRoute>} />
      <Route path="/opciones-cuenta" element={<ProtectedRoute allowedRoles={['admin', 'cliente']}><OpcionesCuenta onBack={() => navigate('/dashboard')} /></ProtectedRoute>} />
      <Route path="/entregas" element={<ProtectedRoute allowedRoles={['admin', 'cliente', 'laboratorista']}><QREntrega /></ProtectedRoute>} />

      {/* NUEVAS RUTAS PARA ÓRDENES DE TRABAJO */}
      <Route
        path="/ordenes"
        element={
          <ProtectedRoute allowedRoles={['admin', 'cliente', 'laboratorista']}>
            <OrdenesLista />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ordenes/nueva"
        element={
          <ProtectedRoute allowedRoles={['admin', 'cliente', 'laboratorista']}>
            <OrdenFormulario />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ordenes/:id"
        element={
          <ProtectedRoute allowedRoles={['admin', 'cliente', 'laboratorista']}>
            <OrdenFormulario />
          </ProtectedRoute>
        }
      />

      {/* 404 -> Landing */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
};

export default App;