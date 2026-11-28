import {parseReferenceBounds} from '../../shared/reference-bounds';
import {assessPersistedObservationReference} from './indicator-normalization.service';

export function observationReferenceSuggestion(row: Parameters<typeof assessPersistedObservationReference>[0]) {
  if (row.manualReviewed || row.referenceLow!=null && row.referenceHigh!=null) return null;
  const bounds = parseReferenceBounds(row.referenceText);
  if (!bounds) return null;
  // A partial stored boundary must agree; never repair conflicting boundaries by guessing.
  if (row.referenceLow != null && row.referenceLow !== bounds.low
    || row.referenceHigh != null && row.referenceHigh !== bounds.high) return null;
  const checked = assessPersistedObservationReference({...row,referenceLow:bounds.low,referenceHigh:bounds.high});
  return checked.status === 'trusted' ? bounds : null;
}
