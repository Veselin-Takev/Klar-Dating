import { MaintenanceOverlay, type MaintenanceOverlayProps } from "./MaintenanceOverlay";

export type MaintenanceProps = MaintenanceOverlayProps;

export function Maintenance(props: MaintenanceProps) {
  return <MaintenanceOverlay {...props} />;
}

export { MaintenanceOverlay };
