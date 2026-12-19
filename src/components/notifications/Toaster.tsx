"use client";

import { Toaster as SonnerToaster } from "sonner";
import { useMediaQuery } from "@/lib/use-media-query";

export function Toaster() {
  const mobile = useMediaQuery("(max-width: 767px)");
  return (
    <SonnerToaster
      theme="dark"
      position="top-right"
      offset={mobile ? 76 : 38}
      gap={10}
      visibleToasts={4}
      closeButton
      toastOptions={{
        unstyled: true,
        classNames: { toast: "pointer-events-auto" },
      }}
    />
  );
}
