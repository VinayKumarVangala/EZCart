// Only tracing may be imported statically: anything that loads pg first would never be instrumented.
import { startTracing } from './tracing.js';

const stopTracing = await startTracing('ezcart-api');
const [{ runApi }, { onShutdown }] = await Promise.all([import('./app.js'), import('./shutdown.js')]);
const stop = await runApi();
onShutdown(async () => {
  await stop();
  await stopTracing();
});
