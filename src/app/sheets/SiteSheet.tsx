import { useMemo } from 'react';
import type { BuildingProject } from '../../model/types';
import type { SheetInfo } from '../../export/sheet';
import { PaperPages } from './drawn/PaperPages';
import { sitePages } from './drawn/site';
import { Spinner } from '../ui';

/** Location plan and site plan as printed. */
export function SiteSheet({ model, paperInfo }: { model: BuildingProject; paperInfo?: SheetInfo | null }) {
  const pages = useMemo(() => sitePages(model), [model]);
  if (!paperInfo)
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-5 w-5 text-ink-3" />
      </div>
    );
  return <PaperPages pages={pages} info={paperInfo} />;
}
