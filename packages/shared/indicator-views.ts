export type IndicatorView = {
 id: string;
 memberId: string;
 name: string;
 rangeMode?: 'specified'|'current'|'history';
 sourceIds?: string[];
 version: number;
 deletedAt: string | null;
 processIds: string[];
 results: Array<{
  id: string;
  reportId: string | null;
  reportVersion: number | null;
  reportTitle?: string | null;
  name: string | null;
  result: string | null;
  unit: string | null;
  recordedAt?: string | null;
  status: 'available' | 'unavailable';
 }>;
};
