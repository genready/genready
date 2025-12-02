import { useContent } from "@/hooks/use-content";
import logoImage from "@assets/genready-ai-logo-150px_1764620632963.png";

export function Footer() {
  const { getContent } = useContent("global");

  return (
    <footer className="bg-white border-t border-slate-200 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <img src={logoImage} alt="Gen Ready" className="w-6 h-6" />
            <span className="text-slate-600 text-sm">
              {getContent("footer.copyright", "Gen Ready © 2025")}
            </span>
          </div>
          <div className="flex items-center space-x-6 text-sm text-slate-500">
            <a href="#" className="hover:text-slate-700">Privacy</a>
            <a href="#" className="hover:text-slate-700">Terms</a>
            <a href="#" className="hover:text-slate-700">Support</a>
          </div>
        </div>
      </div>
    </footer>
  );
}
