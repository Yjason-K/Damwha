import { Navigate } from "react-router";

/** 앱을 켰을 때 최신 회의 하나가 아니라 목록·드롭존·결정/할 일 요약을 먼저 보여 준다. */
export function IndexRoute() {
  return <Navigate to="/meetings" replace />;
}
