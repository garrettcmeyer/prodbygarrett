import Productions from "@/components/music/Productions";
import { musicYears, releases } from "@/lib/music";

export default function MusicPage() {
  return (
    <div className="pt-16">
      <Productions releases={releases} years={musicYears} />
    </div>
  );
}
