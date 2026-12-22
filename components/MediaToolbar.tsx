import type { ReactNode } from "react";

export function MediaToolbar({ navigation, settings, actions }: { navigation?: ReactNode; settings?: ReactNode; actions: ReactNode }) {
  return <div className="media-toolbar">
    {settings && <div className="media-toolbar-settings">{settings}</div>}
    {navigation && <div className="media-toolbar-navigation">{navigation}</div>}
    <div className="media-toolbar-actions">{actions}</div>
  </div>;
}
