import { Component, type ErrorInfo, type ReactNode } from "react";

import { Card } from "@/components/ui/card";

type Props = {
  children: ReactNode;
  fallback: string;
  title: string;
};

type State = {
  hasError: boolean;
};

export class DashboardSectionBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[dashboard-section] ${this.props.title}`, error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <Card className="p-5 bg-card border-destructive/30">
          <h3 className="font-display text-lg text-foreground mb-2">{this.props.title}</h3>
          <p className="text-sm text-muted-foreground">{this.props.fallback}</p>
        </Card>
      );
    }

    return this.props.children;
  }
}
