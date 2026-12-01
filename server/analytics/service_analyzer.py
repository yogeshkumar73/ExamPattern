#!/usr/bin/env python3
"""
Real-Time Service Telemetry & Statistical Health Analyzer
Uses NumPy and Pandas to compute real-time operational statistics,
latency quantiles, moving averages, failure rate distributions,
and anomaly detection for the Battle Arena and platform services.
"""

import sys
import json
import numpy as np
import pandas as pd


def analyze_service_telemetry(traffic_samples, failures):
    """
    Process telemetry samples using NumPy and Pandas.
    """
    if not traffic_samples:
        total_failures = len(failures) if failures else 0
        health_score = max(0.0, round(100.0 - min(60.0, total_failures * 8.0), 1))
        return {
            "engine": "NumPy 2.4 + Pandas 3.1",
            "healthScore": health_score,
            "uptimePct": 100.0 if total_failures == 0 else max(0.0, round(100.0 - min(50.0, total_failures * 5.0), 2)),
            "errorRatePct": 0.0 if total_failures == 0 else 100.0,
            "qps": 0.0,
            "totalSamplesAnalyzed": 0,
            "totalFailuresLogged": total_failures,
            "latency": {
                "mean": 0.0,
                "stdDev": 0.0,
                "variance": 0.0,
                "p50": 0.0,
                "p90": 0.0,
                "p95": 0.0,
                "p99": 0.0,
                "ewma": 0.0,
            },
            "serviceBreakdown": [],
            "anomaliesDetected": 0,
            "anomalySamples": [],
        }

    df = pd.DataFrame(traffic_samples)

    # 1. LATENCY METRICS USING NUMPY
    latencies = df['latencyMs'].to_numpy(dtype=float)
    p50 = float(np.percentile(latencies, 50))
    p90 = float(np.percentile(latencies, 90))
    p95 = float(np.percentile(latencies, 95))
    p99 = float(np.percentile(latencies, 99))
    mean_lat = float(np.mean(latencies))
    std_lat = float(np.std(latencies))
    variance_lat = float(np.var(latencies))

    # 2. PANDAS EXPONENTIALLY WEIGHTED MOVING AVERAGE (EWMA)
    df['ewma_latency'] = df['latencyMs'].ewm(span=15, adjust=False).mean()
    ewma_current = float(df['ewma_latency'].iloc[-1])

    # 3. OVERALL SUCCESS & ERROR RATE VIA PANDAS
    total_samples = len(df)
    success_count = int(df['isSuccess'].sum())
    fail_count = total_samples - success_count
    error_rate_pct = round((fail_count / max(1, total_samples)) * 100, 2)
    uptime_pct = round(100.0 - error_rate_pct, 2)

    # 4. PANDAS GROUPBY SERVICE ANALYSIS
    service_summary = []
    if 'service' in df.columns:
        grouped = df.groupby('service')
        for service_name, group in grouped:
            svc_total = len(group)
            svc_success = int(group['isSuccess'].sum())
            svc_fail = svc_total - svc_success
            svc_lat = group['latencyMs'].to_numpy(dtype=float)
            service_summary.append({
                "service": service_name,
                "totalRequests": svc_total,
                "sharePct": round((svc_total / total_samples) * 100, 1),
                "meanLatencyMs": round(float(np.mean(svc_lat)), 2),
                "p95LatencyMs": round(float(np.percentile(svc_lat, 95)), 2),
                "errorCount": svc_fail,
                "errorRatePct": round((svc_fail / max(1, svc_total)) * 100, 2),
                "status": "operational" if svc_fail == 0 else ("degraded" if svc_fail < 3 else "warning")
            })

    # Sort services by traffic share
    service_summary.sort(key=lambda x: x['totalRequests'], reverse=True)

    # 5. NUMPY ANOMALY DETECTION (Z-Score Threshold = 2.5)
    anomalies = []
    if std_lat > 0:
        z_scores = np.abs((latencies - mean_lat) / std_lat)
        anomaly_indices = np.where(z_scores > 2.5)[0]
        for idx in anomaly_indices[-5:]:
            row = df.iloc[int(idx)]
            anomalies.append({
                "service": str(row.get('service', 'unknown')),
                "latencyMs": float(row['latencyMs']),
                "zScore": round(float(z_scores[idx]), 2),
                "statusCode": int(row.get('statusCode', 200)),
                "isSuccess": bool(row.get('isSuccess', True))
            })

    # 6. OVERALL HEALTH SCORE COMPUTATION (0 - 100)
    # Deductions: error rate (x3), latency penalty if p95 > 50ms
    latency_penalty = max(0.0, (p95 - 40.0) * 0.5)
    health_score = max(10.0, min(100.0, round(100.0 - (error_rate_pct * 3.0) - latency_penalty, 1)))

    # Estimate Current QPS based on timestamps span
    if 'timestamp' in df.columns and len(df) > 1:
        time_span = (df['timestamp'].max() - df['timestamp'].min()) / 1000.0
        qps = round(total_samples / max(1.0, time_span), 2)
    else:
        qps = float(total_samples)

    result = {
        "engine": "NumPy 2.4 + Pandas 3.1",
        "healthScore": health_score,
        "uptimePct": uptime_pct,
        "errorRatePct": error_rate_pct,
        "qps": qps,
        "totalSamplesAnalyzed": total_samples,
        "totalFailuresLogged": len(failures) if failures else fail_count,
        "latency": {
            "mean": round(mean_lat, 2),
            "stdDev": round(std_lat, 2),
            "variance": round(variance_lat, 2),
            "p50": round(p50, 2),
            "p90": round(p90, 2),
            "p95": round(p95, 2),
            "p99": round(p99, 2),
            "ewma": round(ewma_current, 2)
        },
        "serviceBreakdown": service_summary,
        "anomaliesDetected": len(anomalies),
        "anomalySamples": anomalies
    }

    return result


def main():
    try:
        input_data = sys.stdin.read()
        if input_data.strip():
            payload = json.loads(input_data)
            samples = payload.get("samples", [])
            failures = payload.get("failures", [])
        else:
            samples = []
            failures = []

        metrics = analyze_service_telemetry(samples, failures)
        print(json.dumps({"success": True, "data": metrics}))
    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
