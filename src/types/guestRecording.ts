export interface GuestSegment {
	startMs: number;
	endMs: number;
	/** Video may end before audio if the remote camera stopped delivering frames. */
	videoEndMs?: number;
	videoPath: string;
	audioPath: string;
}
