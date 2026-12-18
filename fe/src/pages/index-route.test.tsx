import { cleanup, render, screen } from "@testing-library/react";
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
} from "react-router";
import { afterEach, expect, test } from "vitest";

import { IndexRoute } from "@/pages/index-route";

afterEach(cleanup);

test("/는 전체 회의 목록으로 리다이렉트한다", async () => {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<IndexRoute />} />
        <Route path="/meetings" element={<div>전체 회의 목록</div>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByText("전체 회의 목록")).toBeInTheDocument();
});

test("리다이렉트는 replace라 뒤로가기에 /가 남지 않는다", async () => {
  const router = createMemoryRouter(
    [
      { path: "/", element: <IndexRoute /> },
      { path: "/meetings", element: <div>전체 회의 목록</div> },
    ],
    { initialEntries: ["/"] },
  );
  render(<RouterProvider router={router} />);
  await screen.findByText("전체 회의 목록");
  expect(router.state.historyAction).toBe("REPLACE");
});
