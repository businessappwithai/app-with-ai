import type { ReactNode } from "react";

/**
 * The app's icons, drawn rather than typed. Text glyphs (✻ ☰ 🎙 ↑ ✕) come from whatever font the
 * device has: they differ between Android WebView and Chromium, 🎙 is a colour emoji on Android and
 * a grey outline elsewhere, and none follows the theme. These are one stroke style, `currentColor`,
 * so they take the colour of their button in light and dark mode. They are decorative: every
 * button that holds one carries its own accessible name.
 */
interface IconProps { size?: number }

function Svg({ size = 22, children }: IconProps & { children: ReactNode }): ReactNode {
  return (
    <svg
      className="icon" width={size} height={size} viewBox="0 0 24 24"
      aria-hidden="true" focusable="false"
    >
      {children}
    </svg>
  );
}

export function MicIcon(props: IconProps): ReactNode {
  return <Svg {...props}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></Svg>;
}
export function SendIcon(props: IconProps): ReactNode {
  return <Svg {...props}><path d="M12 19V5M5 12l7-7 7 7" /></Svg>;
}
export function CloseIcon(props: IconProps): ReactNode {
  return <Svg {...props}><path d="M6 6l12 12M18 6L6 18" /></Svg>;
}
export function ChatIcon(props: IconProps): ReactNode {
  return <Svg {...props}><path d="M4 5h16v11H10l-5 4v-4H4z" /></Svg>;
}
export function NotebookIcon(props: IconProps): ReactNode {
  return <Svg {...props}><path d="M6 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6zM6 3v18M10 8h5M10 12h5" /></Svg>;
}
export function ChevronDownIcon(props: IconProps): ReactNode {
  return <Svg {...props}><path d="M6 9l6 6 6-6" /></Svg>;
}
export function PlusIcon(props: IconProps): ReactNode {
  return <Svg {...props}><path d="M12 5v14M5 12h14" /></Svg>;
}
export function CheckIcon(props: IconProps): ReactNode {
  return <Svg {...props}><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>;
}
export function InfoIcon(props: IconProps): ReactNode {
  return <Svg {...props}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.01" /></Svg>;
}
export function DotsIcon(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <circle cx="6" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </Svg>
  );
}
