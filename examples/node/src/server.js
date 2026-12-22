// {{ project_name }}
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

export const NAME = "{{ project_name }}";
const PORT = process.env.PORT || "{{ port }}";

export function createApp() {
  return createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/") return res.end(JSON.stringify({ app: NAME, status: "ok" }));
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "Not found" }));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(PORT, () => console.log(`${NAME} is running at http://localhost:${PORT}`));
}
