import { Component, type ReactNode } from "react";

// A render error takes down the nearest boundary instead of the whole window. The sidebar, status bar and panel have
// their own, so the terminals keep running; the one around App is the last resort, and drawing App again
// starts it over (its first effect ends every terminal).
type Props = { name: string; variant?: "bar" | "root"; children: ReactNode };

export default class Boundary extends Component<Props, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(e: unknown) { return { err: e instanceof Error ? e.message : String(e) }; }
  componentDidCatch(e: unknown, info: { componentStack?: string | null }) {
    window.kd.logError(this.props.name + ": " + (e instanceof Error ? e.stack || e.message : String(e)) + (info.componentStack || ""));
  }
  render() {
    const { name, variant, children } = this.props;
    if (this.state.err === null) return children;
    return (
      <div className={"crash" + (variant ? " " + variant : "")} role="alert">
        <span>{name} 화면을 그리다가 오류가 났습니다</span>
        <span className="mono small dim" data-tip={this.state.err}>{this.state.err}</span>
        {variant === "root" ? <span className="small">다시 그리면 열려 있던 터미널과 세션이 모두 종료됩니다.</span> : null}
        <button className="btn" onClick={() => this.setState({ err: null })}>다시 그리기</button>
      </div>
    );
  }
}
