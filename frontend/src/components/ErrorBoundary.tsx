import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[Lucky10 UI ErrorBoundary]', error, errorInfo);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-black text-white flex items-center justify-center p-6 font-sans">
          <div className="max-w-sm w-full bg-neutral-950 border border-gold/50 rounded-2xl p-6 text-center space-y-4 shadow-xl">
            <h2 className="text-lg font-black text-gold uppercase tracking-wider">
              Something Went Wrong
            </h2>
            <p className="text-xs text-neutral-300 leading-relaxed">
              An unexpected display error occurred. Please tap below to reload the screen safely.
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full py-3 bg-gold text-black font-black text-xs uppercase tracking-widest rounded-xl hover:brightness-110 active:scale-95 transition-all cursor-pointer"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
