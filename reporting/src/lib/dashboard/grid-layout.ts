/**
 * Where each widget of a dashboard sits on the twelve-column grid.
 *
 * Every widget must have an entry by the time the grid draws it. react-grid-layout gives an item
 * it was told nothing about a size of one column by one row, and reports that as a layout change,
 * so a dashboard drawn a moment before its layout was known came out as a column of 80px slivers —
 * and pressing Save Layout kept it that way.
 */

export interface GridItem {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
}

export interface PlacedWidget {
  id: string;
  position_config?: string | null;
}

/** The layout the dashboard itself saved, or an empty list if it saved none that can be read. */
export function savedLayout(layoutConfig: string | null | undefined): GridItem[] {
  if (!layoutConfig) return [];
  try {
    const items = JSON.parse(layoutConfig)?.layouts?.lg;
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function ownPosition(widget: PlacedWidget): GridItem {
  let position: Partial<GridItem> = {};
  try {
    position = JSON.parse(widget.position_config || "{}") ?? {};
  } catch {
    // An unreadable position takes the defaults below.
  }
  return {
    i: widget.id,
    x: position.x || 0,
    y: position.y || 0,
    w: position.w || 4,
    h: position.h || 4,
    minW: position.minW || 2,
    minH: position.minH || 2,
  };
}

/**
 * One entry per widget, in widget order: what the person moved since opening the page, else what
 * the dashboard saved, else the widget's own position.
 */
export function gridLayout(
  widgets: PlacedWidget[],
  saved: GridItem[],
  moved: GridItem[] | null
): GridItem[] {
  return widgets.map(
    (widget) =>
      moved?.find((item) => item.i === widget.id) ??
      saved.find((item) => item.i === widget.id) ??
      ownPosition(widget)
  );
}
