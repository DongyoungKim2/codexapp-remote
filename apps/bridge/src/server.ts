import { createApp } from "./app.js";

const { app, services } = await createApp();

await app.listen({
  host: services.config.host,
  port: services.config.port
});

