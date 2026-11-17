import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SliderControl } from "@/components/video-editor/SliderControl";
import { SectionLabel } from "./SettingsSectionLabel";
import type { ResolvedSettingsPanelProps } from "./settingsPanelDefaults";
import { useSettingsTranslations } from "./useSettingsTranslations";

export const audioSettingsKeys = [
	"selectedAudioVolume",
	"selectedGuestAudioOffsetMs",
	"guestAudioOffsetLimitMs",
	"onGuestAudioOffsetChange",
	"selectedAudioNormalize",
	"onAudioVolumeChange",
	"onAudioNormalizeChange",
] as const;
type Props = Pick<ResolvedSettingsPanelProps, (typeof audioSettingsKeys)[number]>;
export function AudioSettings(props: Props) {
	const {
		selectedAudioVolume,
		selectedGuestAudioOffsetMs,
		guestAudioOffsetLimitMs = 0,
		onGuestAudioOffsetChange,
		selectedAudioNormalize,
		onAudioVolumeChange,
		onAudioNormalizeChange,
	} = props;
	const { tSettings, t } = useSettingsTranslations();

	return (
		<section className="flex flex-col gap-3">
			<div className="flex items-center justify-between gap-3">
				<SectionLabel>{tSettings("audio.volumeTitle", "Audio")}</SectionLabel>
				<Button
					className="text-xs text-muted"
					size="sm"
					variant="ghost"
					type="button"
					onClick={() => {
						onAudioVolumeChange?.(1);
						onAudioNormalizeChange?.(false);
						onGuestAudioOffsetChange?.(0);
					}}
				>
					{t("common.actions.reset", "Reset")}
				</Button>
			</div>
			<SliderControl
				label={tSettings("audio.volume", "Volume")}
				value={selectedAudioVolume ?? 1}
				min={0}
				max={1}
				step={0.01}
				onChange={(v) => onAudioVolumeChange?.(v)}
				formatValue={(v) => `${Math.round(v * 100)}%`}
			/>
			{selectedGuestAudioOffsetMs !== undefined && guestAudioOffsetLimitMs > 0 && (
				<SliderControl
					label={tSettings("audio.guestAudioOffset", "Guest audio sync")}
					value={selectedGuestAudioOffsetMs}
					min={-guestAudioOffsetLimitMs}
					max={guestAudioOffsetLimitMs}
					step={10}
					onChange={(value) => onGuestAudioOffsetChange?.(value)}
					formatValue={(value) =>
						value < 0
							? tSettings("audio.guestAudioEarlier", "{{ms}} ms earlier", {
									ms: -value,
								})
							: value > 0
								? tSettings("audio.guestAudioLater", "{{ms}} ms later", {
										ms: value,
									})
								: "0 ms"
					}
				/>
			)}
			<div className="flex items-center justify-between py-2">
				<span className="text-xs text-muted-foreground">
					{tSettings("audio.normalize", "Normalize")}
				</span>
				<Switch
					aria-label={tSettings("audio.normalize", "Normalize")}
					checked={Boolean(selectedAudioNormalize)}
					onCheckedChange={(v) => onAudioNormalizeChange?.(v)}
				/>
			</div>
		</section>
	);
}
