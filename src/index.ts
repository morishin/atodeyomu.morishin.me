// Worker entrypoint. Routes live in app.tsx (JSX needs a .tsx file).
// Requests that match a file in public/ are served by Static Assets before reaching the Worker.
import app from "./app";

export default app;
