import { Component, ReactNode } from "react";
import { WarningIcon } from "./icons.tsx";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      return (
        <div className="page crash" role="alert">
          <div className="failed">
            <div className="label">
              <WarningIcon size={14} />
              Error
            </div>
          </div>
          <h1>Something went wrong.</h1>
          <p style={{ margin: "16px 0 0", fontSize: 14, lineHeight: 1.55, color: "var(--ink-2)" }}>
            This page failed to draw. The header still works, and nothing in your library changed.
          </p>
          <p className="trace">{this.state.error?.message ?? "An unexpected error occurred."}</p>
          <div className="failed">
            <div className="actions" style={{ marginTop: 20 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => this.setState({ hasError: false, error: null })}
              >
                Try again
              </button>
              <a className="btn" href="/">
                Go to Today
              </a>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
