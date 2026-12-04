/** Abuse limits of the public Lab upload (each one decodes and stores an image). */
import type { LimitRule } from "../auth/rate-limit.ts";

export function labUploadLimitRules(ip: string | null): LimitRule[] {
  return [
    ...(ip
      ? [
          { key: `lab-upload:ip:${ip}`, max: 30, windowSeconds: 15 * 60 },
          { key: `lab-upload-day:ip:${ip}`, max: 100, windowSeconds: 24 * 3600 },
        ]
      : []),
    // Everyone together: bounds the disk and processing an address-rotating client can use.
    { key: "lab-upload:all", max: 600, windowSeconds: 3600 },
  ];
}
