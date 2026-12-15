import { useMemo } from 'react';
import type { BuildingProject } from '../../model/types';
import type { SheetInfo } from '../../export/sheet';
import { PaperPages } from './drawn/PaperPages';
import { architecturalPages } from './drawn/architectural';
import { Spinner } from '../ui';

/** Door and window schedule, staircase plans and typical details, as printed. */
export function SchedulesSheet({ model, paperInfo }: { model: BuildingProject; paperInfo?: SheetInfo | null }) {
  const pages = useMemo(() => architecturalPages(model), [model]);
  if (!paperInfo)
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-5 w-5 text-ink-3" />
      </div>
    );
  return <PaperPages pages={pages} info={paperInfo} />;
}
