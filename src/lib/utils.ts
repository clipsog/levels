/*
 * Adapted from ObsidianUI (https://obsidianui.dev)
 * MIT License — Copyright (c) 2026 ObsidianUI
 */
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
