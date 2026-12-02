import React, { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';

// ============================================
// CIERRE DE SESIÓN POR INACTIVIDAD
//
// - Tras 1 hora sin actividad (mouse, teclado, toque, scroll) se cierra la sesión.
// - 2 minutos antes aparece un aviso con cuenta regresiva y el botón
//   "Seguir conectado". Si nadie responde, se cierra la sesión.
// - La última actividad se guarda en localStorage, así todas las pestañas
//   abiertas comparten el mismo reloj: si trabaja en una, no se cierra la otra.
// - Si el navegador estuvo cerrado más de 1 hora, App.tsx cierra la sesión
//   al volver a abrir (ver sesionVencidaPorInactividad).
// ============================================

export const MINUTOS_INACTIVIDAD = 60;
export const MINUTOS_AVISO = 2;

const LIMITE_MS = MINUTOS_INACTIVIDAD * 60 * 1000;
const AVISO_MS = MINUTOS_AVISO * 60 * 1000;
const CLAVE_ACTIVIDAD = 'dentalflow:ultima-actividad';
const CLAVE_CIERRE = 'dentalflow:cierre-por-inactividad';
const GUARDAR_CADA_MS = 15 * 1000; // no escribir en localStorage en cada movimiento del mouse

const EVENTOS_ACTIVIDAD = ['mousedown', 'mousemove', 'keydown', 'wheel', 'scroll', 'touchstart'] as const;

const leerUltimaActividad = (): number | null => {
  try {
    const valor = Number(localStorage.getItem(CLAVE_ACTIVIDAD));
    return Number.isFinite(valor) && valor > 0 ? valor : null;
  } catch {
    return null;
  }
};

export const marcarActividad = () => {
  try { localStorage.setItem(CLAVE_ACTIVIDAD, String(Date.now())); } catch { /* sin almacenamiento */ }
};

export const limpiarActividad = () => {
  try { localStorage.removeItem(CLAVE_ACTIVIDAD); } catch { /* sin almacenamiento */ }
};

// true si la última actividad registrada tiene más de 1 hora.
// Sin registro (primer ingreso tras esta versión) se considera activa.
export const sesionVencidaPorInactividad = (): boolean => {
  const ultima = leerUltimaActividad();
  return ultima !== null && Date.now() - ultima >= LIMITE_MS;
};

// Cierra solo la sesión de este navegador (scope 'local'): no desconecta
// al usuario en sus otros dispositivos.
export const cerrarSesionPorInactividad = async () => {
  limpiarActividad();
  try { sessionStorage.setItem(CLAVE_CIERRE, '1'); } catch { /* sin almacenamiento */ }
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch (error) {
    console.error('Error cerrando sesión por inactividad:', error);
  }
};

// true mientras está pendiente el aviso de cierre por inactividad (no lo consume)
export const hayCierrePorInactividad = (): boolean => {
  try { return !!sessionStorage.getItem(CLAVE_CIERRE); } catch { return false; }
};

// Devuelve true una sola vez después de un cierre por inactividad (para avisar en la siguiente pantalla)
export const consumirAvisoCierre = (): boolean => {
  try {
    if (sessionStorage.getItem(CLAVE_CIERRE)) {
      sessionStorage.removeItem(CLAVE_CIERRE);
      return true;
    }
  } catch { /* sin almacenamiento */ }
  return false;
};

const formatoCuenta = (ms: number) => {
  const totalSeg = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSeg / 60);
  const seg = totalSeg % 60;
  return `${min}:${String(seg).padStart(2, '0')}`;
};

interface Props {
  activo: boolean; // true mientras hay un usuario con sesión iniciada
}

const CierreSesionInactividad: React.FC<Props> = ({ activo }) => {
  const [restanteMs, setRestanteMs] = useState<number | null>(null); // null = sin aviso
  const avisoVisible = useRef(false);
  const ultimoGuardado = useRef(0);
  const cerrando = useRef(false);
  const botonSeguir = useRef<HTMLButtonElement>(null);

  const seguirConectado = useCallback(() => {
    marcarActividad();
    ultimoGuardado.current = Date.now();
    avisoVisible.current = false;
    setRestanteMs(null);
  }, []);

  const cerrarAhora = useCallback(async () => {
    if (cerrando.current) return;
    cerrando.current = true;
    await cerrarSesionPorInactividad();
    // App.tsx escucha SIGNED_OUT y redirige al login; respaldo por si no llega el evento
    window.setTimeout(() => { window.location.href = '/login'; }, 1500);
  }, []);

  // Registrar actividad del usuario (con pausa mientras se muestra el aviso:
  // ahí tiene que responder con el botón)
  useEffect(() => {
    if (!activo) return;
    cerrando.current = false;
    if (leerUltimaActividad() === null) marcarActividad();

    const alActuar = () => {
      if (avisoVisible.current) return;
      const ahora = Date.now();
      if (ahora - ultimoGuardado.current < GUARDAR_CADA_MS) return;
      ultimoGuardado.current = ahora;
      marcarActividad();
    };

    EVENTOS_ACTIVIDAD.forEach(ev => window.addEventListener(ev, alActuar, { passive: true }));
    return () => {
      EVENTOS_ACTIVIDAD.forEach(ev => window.removeEventListener(ev, alActuar));
    };
  }, [activo]);

  // Reloj: revisa cada segundo cuánto falta
  useEffect(() => {
    if (!activo) {
      avisoVisible.current = false;
      setRestanteMs(null);
      return;
    }

    const revisar = () => {
      const ultima = leerUltimaActividad();
      if (ultima === null) {
        // Otra pestaña cerró la sesión (o se borró el registro): si ya no hay sesión, salir
        if (cerrando.current) return;
        supabase.auth.getSession().then(({ data }) => {
          if (data.session) marcarActividad();
          else if (!cerrando.current) {
            cerrando.current = true;
            window.location.href = '/login';
          }
        });
        return;
      }
      const restante = LIMITE_MS - (Date.now() - ultima);
      if (restante <= 0) {
        cerrarAhora();
        return;
      }
      if (restante <= AVISO_MS) {
        avisoVisible.current = true;
        setRestanteMs(restante);
      } else if (avisoVisible.current) {
        // Respondieron "Seguir conectado" en otra pestaña
        avisoVisible.current = false;
        setRestanteMs(null);
      }
    };

    revisar();
    const intervalo = window.setInterval(revisar, 1000);
    // Al volver a la pestaña (el navegador frena los relojes en segundo plano)
    const alVolver = () => { if (document.visibilityState === 'visible') revisar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [activo, cerrarAhora]);

  const mostrando = activo && restanteMs !== null;

  useEffect(() => {
    if (mostrando) botonSeguir.current?.focus();
  }, [mostrando]);

  if (!mostrando) return null;

  return (
    <div style={estilos.fondo}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="inactividad-titulo" style={estilos.caja}>
        <div style={estilos.icono}>⏳</div>
        <h2 id="inactividad-titulo" style={estilos.titulo}>¿Sigues ahí?</h2>
        <p style={estilos.mensaje}>
          Por seguridad, tu sesión se cerrará por inactividad en
        </p>
        <div style={estilos.cuenta} aria-live="polite">{formatoCuenta(restanteMs!)}</div>
        <p style={estilos.nota}>Lo que no hayas guardado se perderá.</p>
        <div style={estilos.botones}>
          <button type="button" style={estilos.cerrar} onClick={cerrarAhora}>
            Cerrar sesión
          </button>
          <button type="button" ref={botonSeguir} style={estilos.seguir} onClick={seguirConectado}>
            Seguir conectado
          </button>
        </div>
      </div>
    </div>
  );
};

const estilos: { [k: string]: React.CSSProperties } = {
  fondo: {
    position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.55)', display: 'flex',
    alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 10002,
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
  },
  caja: {
    backgroundColor: 'white', borderRadius: '16px', padding: '24px', width: '100%', maxWidth: '400px',
    boxShadow: '0 20px 50px rgba(15, 23, 42, 0.3)', textAlign: 'center', boxSizing: 'border-box'
  },
  icono: {
    width: '52px', height: '52px', borderRadius: '50%', display: 'flex', alignItems: 'center',
    justifyContent: 'center', fontSize: '26px', margin: '0 auto 12px', backgroundColor: '#fef3c7'
  },
  titulo: { fontSize: '1.2rem', fontWeight: 700, color: '#0f172a', margin: '0 0 6px' },
  mensaje: { fontSize: '0.95rem', color: '#475569', lineHeight: 1.5, margin: 0 },
  cuenta: {
    fontSize: '2.25rem', fontWeight: 800, color: '#b45309', margin: '8px 0 4px',
    fontVariantNumeric: 'tabular-nums'
  },
  nota: { fontSize: '0.8rem', color: '#94a3b8', margin: 0 },
  botones: { display: 'flex', gap: '10px', justifyContent: 'center', marginTop: '20px', flexWrap: 'wrap' },
  cerrar: {
    flex: '1 1 120px', padding: '10px 16px', borderRadius: '8px', border: '1px solid #cbd5e1',
    backgroundColor: 'white', color: '#334155', fontWeight: 600, fontSize: '0.9375rem', cursor: 'pointer'
  },
  seguir: {
    flex: '1 1 140px', padding: '10px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#2563eb',
    color: 'white', fontWeight: 600, fontSize: '0.9375rem', cursor: 'pointer'
  }
};

export default CierreSesionInactividad;
