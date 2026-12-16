import { useEffect, useState } from "react";
import { resolveVideoUrl } from "../projectMediaPaths";

export function useGuestCameraSource(sourcePath: string | undefined) {
	const [guestMedia, setGuestMedia] = useState<{ path: string; url: string } | null>(null);
	useEffect(() => {
		if (!sourcePath) return;
		let current = true;
		void resolveVideoUrl(sourcePath)
			.then((url) => {
				if (current) setGuestMedia({ path: sourcePath, url });
			})
			.catch(() => {
				if (current) setGuestMedia(null);
			});
		return () => {
			current = false;
		};
	}, [sourcePath]);
	return guestMedia && guestMedia.path === sourcePath ? guestMedia.url : null;
}
