import { register } from 'node:module';

/** Starts OpenTelemetry only when an exporter is configured. Must run before http or pg are imported. */
export async function startTracing(serviceName: string): Promise<() => Promise<void>> {
  const url = process.env['OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'];
  if (!url) return async () => {};
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);
  const [{ NodeSDK }, { OTLPTraceExporter }, { HttpInstrumentation }, { PgInstrumentation }] = await Promise.all([
    import('@opentelemetry/sdk-node'),
    import('@opentelemetry/exporter-trace-otlp-http'),
    import('@opentelemetry/instrumentation-http'),
    import('@opentelemetry/instrumentation-pg'),
  ]);
  const sdk = new NodeSDK({
    serviceName,
    traceExporter: new OTLPTraceExporter({ url }),
    instrumentations: [
      new HttpInstrumentation({ ignoreIncomingRequestHook: (r) => /^\/(health|metrics)/.test(r.url ?? '') }),
      new PgInstrumentation({ requireParentSpan: true }),
    ],
  });
  sdk.start();
  return () => sdk.shutdown();
}
