import type { NextFunction, Request, Response } from 'express';

const MAX_LATENCY_SAMPLES = 2_000;

class MetricsRegistry {
  private requestCount = 0;
  private error5xxCount = 0;
  private error4xxCount = 0;
  private latencySamples: number[] = [];
  private activeSockets = 0;
  private webhookMetrics = {
    received: 0,
    processed: 0,
    invalidSignature: 0,
    failed: 0,
  };
  private lastWorkerHeartbeatAt: string | null = null;

  recordHttpRequest(statusCode: number, durationMs: number): void {
    this.requestCount += 1;
    if (statusCode >= 500) {
      this.error5xxCount += 1;
    } else if (statusCode >= 400) {
      this.error4xxCount += 1;
    }

    this.latencySamples.push(Math.max(0, Math.round(durationMs * 100) / 100));
    if (this.latencySamples.length > MAX_LATENCY_SAMPLES) {
      this.latencySamples.shift();
    }
  }

  setActiveSockets(count: number): void {
    this.activeSockets = Math.max(0, count);
  }

  recordWebhookEvent(outcome: 'received' | 'processed' | 'invalidSignature' | 'failed'): void {
    this.webhookMetrics[outcome] += 1;
  }

  setLastWorkerHeartbeat(isoTimestamp: string): void {
    this.lastWorkerHeartbeatAt = isoTimestamp;
  }

  getHttpSummary() {
    const samples = [...this.latencySamples].sort((a, b) => a - b);
    const total = samples.reduce((acc, v) => acc + v, 0);
    const avgLatencyMs = samples.length > 0 ? Number((total / samples.length).toFixed(2)) : 0;
    const p95Index =
      samples.length > 0 ? Math.min(samples.length - 1, Math.floor(samples.length * 0.95)) : 0;
    const p95LatencyMs = samples.length > 0 ? (samples[p95Index] ?? 0) : 0;

    return {
      requestCount: this.requestCount,
      error4xxCount: this.error4xxCount,
      error5xxCount: this.error5xxCount,
      errorRate5xx:
        this.requestCount > 0 ? Number((this.error5xxCount / this.requestCount).toFixed(4)) : 0,
      avgLatencyMs,
      p95LatencyMs,
      activeSockets: this.activeSockets,
      webhooks: { ...this.webhookMetrics },
      lastWorkerHeartbeatAt: this.lastWorkerHeartbeatAt,
    };
  }
}

export const metricsRegistry = new MetricsRegistry();

export function requestMetricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = performance.now();
  res.on('finish', () => {
    if (req.path === '/health' || req.path === '/health/live') {
      return;
    }
    metricsRegistry.recordHttpRequest(res.statusCode, performance.now() - start);
  });
  next();
}
