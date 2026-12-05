import React from "react";
import Image from "next/image";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { VisuallyHidden } from "./ui/visually-hidden";
import { About } from "./About";

interface LogoProps {
  isCollapsed: boolean;
  doodlePath?: string | null;
  doodleDate?: string | null;
}

const Logo = React.forwardRef<HTMLButtonElement, LogoProps>(
  ({ isCollapsed, doodlePath, doodleDate }, ref) => {
    const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
    const doodleSrc = doodlePath && doodleDate
      ? `${convertFileSrc(doodlePath)}?d=${doodleDate}`
      : null;
    return (
      <Dialog aria-describedby={undefined}>
        <DialogTrigger asChild>
          <button ref={ref} type="button" className="bearings-side-brand" aria-label="About Bearings" title="About Bearings">
            {isCollapsed && doodleSrc && doodleSrc !== failedSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={doodleSrc}
                alt="Bearings"
                width={32}
                height={32}
                onError={() => setFailedSrc(doodleSrc)}
              />
            ) : (
              <Image
                src="/logo.svg"
                alt=""
                width={isCollapsed ? 32 : 24}
                height={isCollapsed ? 32 : 24}
                className="bearings-logo-hover dark:invert"
                priority
              />
            )}
            {!isCollapsed && <span>Bearings</span>}
          </button>
        </DialogTrigger>
        <DialogContent>
          <VisuallyHidden>
            <DialogTitle>About Bearings</DialogTitle>
          </VisuallyHidden>
          <About />
        </DialogContent>
      </Dialog>
    );
  },
);

Logo.displayName = "Logo";

export default Logo;
