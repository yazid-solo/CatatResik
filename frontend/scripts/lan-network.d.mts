export interface LanIpv4Entry {
  name: string;
  address: string;
}

export function isPrivateLanIpv4(address: string): boolean;
export function listLanIpv4Entries(): LanIpv4Entry[];
export function getLocalDevOrigins(): string[];

