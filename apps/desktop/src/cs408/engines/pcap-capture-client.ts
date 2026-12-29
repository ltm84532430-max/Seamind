import { invoke } from '@tauri-apps/api/core';

export interface CaptureEngineInfo {
  id: string;
  name: string;
  available: boolean;
  path: string | null;
  version: string | null;
  note: string;
}

export interface CaptureInterfaceInfo {
  index: string;
  name: string;
  description: string;
}

export interface CaptureEnvironmentReport {
  engines: CaptureEngineInfo[];
  preferredEngine: string | null;
  interfaces: CaptureInterfaceInfo[];
  hint: string;
}

export interface PacketCaptureResult {
  ok: boolean;
  engine: string;
  interfaceName: string;
  pcapBase64: string | null;
  byteLength: number;
  message: string;
}

export async function cs408DetectCaptureTools(): Promise<CaptureEnvironmentReport> {
  return invoke<CaptureEnvironmentReport>('cs408_detect_capture_tools');
}

export async function cs408RunPacketCapture(params: {
  interfaceId: string;
  durationSecs: number;
  maxPackets: number;
  bpfFilter: string | null;
}): Promise<PacketCaptureResult> {
  return invoke<PacketCaptureResult>('cs408_run_packet_capture', params);
}
