import { Component } from 'react';

export default class ErrorBoundaryCarga extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Error al cargar la aplicación:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 text-slate-100">
          <section className="max-w-md text-center" role="alert">
            <h1 className="text-xl font-bold">No se pudo cargar el sistema</h1>
            <p className="mt-3 text-sm text-slate-300">
              Puede ser un problema temporal de conexión o una versión guardada en el navegador.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-lg bg-amber-500 px-5 py-3 font-semibold text-slate-950 hover:bg-amber-400"
            >
              Volver a cargar
            </button>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
