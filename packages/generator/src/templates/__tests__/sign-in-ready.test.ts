/**
 * The server sends the sign-in form as HTML before the code that answers it has loaded. A click in
 * between was lost: the generated browser tests stayed on the form in about one sign-in in four.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const login = readFileSync(
  join(
    import.meta.dirname,
    "../../../templates/tanstack-start-nestjs/frontend/src/routes/auth/login.tsx"
  ),
  "utf8"
);

it("takes no input until the page answers it", () => {
  expect(login).toContain("const [ready, setReady] = useState(false);");
  expect(login).toContain("useEffect(() => setReady(true), []);");
  const controls = [...login.matchAll(/disabled=\{([^}]+)\}/g)].map((m) => m[1]);
  expect(controls.length).toBeGreaterThanOrEqual(4);
  for (const condition of controls) expect(condition).toContain("!ready");
});
