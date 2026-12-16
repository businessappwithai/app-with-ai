/**
 * Generate an application from a project's model.
 *
 * The project's EML document is written to disk and handed to the generator
 * CLI, which is the same command a developer runs by hand. Going through the
 * CLI rather than calling the generator in-process means there is one execution
 * path: the pre-flight EML check and auto-fix, the parse, the categories, the
 * manifest and the post-generation setup all happen exactly once, in one place,
 * and the app cannot drift from the command line the way it did when it
 * assembled the generator's options itself.
 *
 * The `.mmd` is kept next to the output so the generated application always has
 * the model that produced it sitting beside it.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createFileRoute } from "@tanstack/react-router";
import { requireProjectAccess } from "@/lib/project-access";

/** Resolve the generator CLI entry point, preferring the built bundle. */
async function resolveCli(cwd: string): Promise<string | null> {
  const candidates = [
    path.join(cwd, "packages/generator/dist/cli/generate.js"),
    path.join(cwd, "node_modules/@appwithai/generator/dist/cli/generate.js"),
    path.join(cwd, "packages/generator/src/cli/generate.ts"),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // try the next one
    }
  }
  return null;
}

export const Route = createFileRoute("/api/generate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = await request.json();
        const { projectId, stackType, stackOption, erdCode } = body;

        // Settled before the stream opens, so a refusal is a status rather than
        // an SSE frame inside a 200. Generation reads the project's model, runs
        // a process per request and records the result on the project row — all
        // three were available to any caller who could name a project id.
        if (!projectId) {
          return new Response(JSON.stringify({ error: "Missing required field: projectId" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const access = await requireProjectAccess(request, String(projectId), "read_write");
        if (access.response) return access.response;

        const encoder = new TextEncoder();

        const stream = new ReadableStream({
          async start(controller) {
            let closed = false;
            const send = (payload: Record<string, unknown>) => {
              if (closed) return;
              try {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
              } catch {
                closed = true;
              }
            };
            const sendLog = (level: string, message: string) => send({ log: message, level });
            const finish = () => {
              if (closed) return;
              closed = true;
              controller.close();
            };

            let stagingRoot: string | undefined;
            try {
              const { prepareGeneration, publishGeneration } = await import(
                "@/lib/server/project-repository"
              );
              const { projectDb } = await import("@appwithai/core/services");
              const { parseModel } = await import("@appwithai/generator");

              sendLog("info", "Loading project details...");
              const project = await projectDb.findById(projectId);
              if (!project) {
                send({ error: "Project not found in database" });
                return finish();
              }

              const prepared = await prepareGeneration(projectId, access.user.id, {
                model: erdCode || project.erdCode,
                requestId: body.requestId ? `${body.requestId}-model` : undefined,
                expectedCommit: body.expectedCommit,
              });
              const finalErdCode = prepared.model;
              if (!finalErdCode) {
                send({ error: "No ERD code found. Please create an ERD diagram first." });
                return finish();
              }

              const rawStackType =
                stackOption || stackType || project.stackType || "local";
              // All UI stack aliases map to tanstackjs-nestjs for the CLI.
              // "executable" and "wasm" add post-generation steps; "local" and
              // "docker" are identical at generation time (docker files are
              // always included in the generated output).
              const generatorStackType =
                rawStackType === "executable" ||
                rawStackType === "local" ||
                rawStackType === "docker" ||
                rawStackType === "wasm"
                  ? "tanstackjs-nestjs"
                  : rawStackType;
              const finalStackType = generatorStackType;

              // Parse up front so the log names what is about to be generated
              // and an unparseable model fails before anything is written.
              const model = parseModel(finalErdCode);
              sendLog(
                "success",
                `Parsed ${model.entities.length} entities and ${model.relationships.length} relationships`
              );
              sendLog(
                "success",
                `Resolved ${model.categories.length} entity categories: ${model.categories
                  .map((category) => category.name)
                  .sort()
                  .join(", ")}`
              );

              const { DEFAULT_APP_PORT } = await import("@/lib/generated-ports");
              const appPort = project.port || DEFAULT_APP_PORT;

              const cwd = process.cwd();
              const outputDir = prepared.directory;
              stagingRoot = await fs.mkdtemp(path.join(path.dirname(outputDir), ".generation-"));
              const stageOutput = path.join(stagingRoot, "application");
              const modelPath = path.join(stagingRoot, "input.eml.mmd");
              await fs.writeFile(modelPath, finalErdCode, "utf-8");
              sendLog("info", `Generating from saved model ${prepared.modelCommit.slice(0, 8)}`);

              const cli = await resolveCli(cwd);
              if (!cli) {
                send({
                  error:
                    "Generator CLI not found. Run `bun --filter @appwithai/generator build` and try again.",
                });
                return finish();
              }

              const args = [
                cli,
                "generate",
                "--input",
                modelPath,
                "--output",
                stageOutput,
                "--name",
                project.name || `project-${projectId}`,
                "--description",
                project.description || `Generated ${rawStackType} application`,
                "--stack",
                finalStackType,
                // A project owns an adjacent pair: the app on the port it was
                // allocated, the API one above. Passing only --port set the
                // *backend* port and let the frontend default to one above it,
                // so a project allocated 4003 served its app on 4004 — a port
                // the next project also thought it owned.
                "--frontend-port",
                String(appPort),
                "--port",
                String(appPort + 1),
                "--db",
                project.databaseType === "sqlite" ? "sqlite" : "postgresql",
                "--force",
                // The browser is waiting on this stream: installing dependencies
                // and migrating a database would hold it open for minutes. The
                // generated README documents the setup command.
                "--no-setup",
                // The reporting platform is fetched by its Dockerfile, not copied in: the project's
                // source is kept in a git history that refuses a file over 5 MB (project-git.ts),
                // and the platform carries a 7 MB Monaco worker.
                "--no-vendor-reporting",
              ];

              sendLog("info", `Running: appwithai generate --input ${path.basename(modelPath)}`);

              const exitCode = await new Promise<number>((resolve) => {
                const child = spawn("bun", args, { cwd, env: process.env });

                const relay = (level: string) => (chunk: Buffer) => {
                  for (const line of chunk.toString().split("\n")) {
                    const text = line.replace(/\s+$/, "");
                    if (text.trim()) sendLog(level, text);
                  }
                };

                child.stdout.on("data", relay("info"));
                child.stderr.on("data", relay("warn"));
                child.on("error", (error) => {
                  sendLog("error", `Failed to start the generator CLI: ${error.message}`);
                  resolve(1);
                });
                child.on("close", (code) => resolve(code ?? 1));
              });

              if (exitCode !== 0) {
                send({ error: `Generator CLI exited with code ${exitCode}` });
                return finish();
              }

              // Compile the backend into a standalone Bun executable when the
              // user selected the "executable" stack option.  The generator
              // already wrote the full NestJS source; this step bundles it into
              // a single self-contained binary that needs no runtime.
              if (rawStackType === "executable") {
                const projectName = (project.name || `project-${projectId}`)
                  .toLowerCase()
                  .replace(/[^a-z0-9-]/g, "-");
                const backendDir = path.join(stageOutput, "backend");
                const executablePath = path.join(backendDir, `${projectName}-server`);

                sendLog("info", "Installing backend dependencies for executable compile…");
                const installCode = await new Promise<number>((resolve) => {
                  const child = spawn("bun", ["install"], {
                    cwd: stageOutput,
                    env: process.env,
                  });
                  child.stdout.on("data", (chunk: Buffer) => {
                    for (const line of chunk.toString().split("\n")) {
                      const text = line.replace(/\s+$/, "");
                      if (text.trim()) sendLog("info", text);
                    }
                  });
                  child.stderr.on("data", (chunk: Buffer) => {
                    for (const line of chunk.toString().split("\n")) {
                      const text = line.replace(/\s+$/, "");
                      if (text.trim()) sendLog("warn", text);
                    }
                  });
                  child.on("error", (err) => {
                    sendLog("error", `bun install failed: ${err.message}`);
                    resolve(1);
                  });
                  child.on("close", (code) => resolve(code ?? 1));
                });

                if (installCode !== 0) {
                  send({ error: "bun install failed; cannot compile executable" });
                  return finish();
                }

                sendLog(
                  "info",
                  `Compiling backend to executable: bun build --compile backend/src/main.ts`
                );
                const compileCode = await new Promise<number>((resolve) => {
                  // NestJS loads optional peer deps via dynamic require(); mark
                  // them external so bun build --compile resolves successfully.
                  const nestjsOptionalPeers = [
                    "@nestjs/microservices",
                    "@nestjs/platform-express",
                    "@nestjs/websockets/socket-module",
                    "@fastify/view",
                  ];
                  const child = spawn(
                    "bun",
                    [
                      "build",
                      "--compile",
                      "backend/src/main.ts",
                      `--outfile=${path.relative(stageOutput, executablePath)}`,
                      ...nestjsOptionalPeers.flatMap((pkg) => ["--external", pkg]),
                    ],
                    { cwd: stageOutput, env: process.env }
                  );
                  child.stdout.on("data", (chunk: Buffer) => {
                    for (const line of chunk.toString().split("\n")) {
                      const text = line.replace(/\s+$/, "");
                      if (text.trim()) sendLog("info", text);
                    }
                  });
                  child.stderr.on("data", (chunk: Buffer) => {
                    for (const line of chunk.toString().split("\n")) {
                      const text = line.replace(/\s+$/, "");
                      if (text.trim()) sendLog("warn", text);
                    }
                  });
                  child.on("error", (err) => {
                    sendLog("error", `bun build --compile failed: ${err.message}`);
                    resolve(1);
                  });
                  child.on("close", (code) => resolve(code ?? 1));
                });

                if (compileCode !== 0) {
                  sendLog(
                    "warn",
                    "Executable compile failed — the full source is still available to run with bun"
                  );
                } else {
                  sendLog(
                    "success",
                    `Executable written: backend/${projectName}-server  (run it directly — no bun/node needed)`
                  );
                }
              }

              const result = await publishGeneration(
                projectId,
                access.user.id,
                prepared,
                stageOutput,
                {
                  stack: rawStackType,
                  frontendPort: appPort,
                  backendPort: appPort + 1,
                  database: project.databaseType === "sqlite" ? "sqlite" : "postgresql",
                  generator: "@appwithai/generator",
                  generatorRevision: createHash("sha256")
                    .update(await fs.readFile(cli))
                    .digest("hex"),
                },
                body.requestId
              );
              sendLog("success", `Code saved to local Git ${result.commit.slice(0, 8)}`);
              if (result.stale)
                sendLog(
                  "warn",
                  "The saved model changed during generation. This output is linked to its original input."
                );
              send({
                complete: true,
                path: outputDir,
                model: path.join(outputDir, ".appwithai/generated-model.eml.mmd"),
                ...result,
              });
              finish();
            } catch (error) {
              console.error("Generation error:", error);
              send({ error: error instanceof Error ? error.message : "Generation failed" });
              finish();
            } finally {
              if (stagingRoot) await fs.rm(stagingRoot, { recursive: true, force: true });
            }
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          },
        });
      },
    },
  },
});
