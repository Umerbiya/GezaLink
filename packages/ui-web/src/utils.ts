import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Standard style-merging logic utilizing clsx and tailwind-merge
 * to support programmatic class injections from upstream applications.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
