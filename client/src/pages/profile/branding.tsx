import { useRef, useState, useEffect } from 'react';
import { Link } from 'wouter';
import { useAuth } from '@/hooks/use-auth';
import { getPlanLabel, hasFeature, plansWithFeature } from '@shared/plans';
import { DEFAULT_ACCENT } from '@shared/printBranding';
import { useBrandNameSave, useBrandLogoUpload, useBrandLogoRemove } from '@/hooks/use-branding';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Loader2, ImagePlus, Trash2, Lock } from 'lucide-react';

// The plans that include white-label, by their labels. Each size of a family
// shares its label, so the list drops repeats.
const WHITE_LABEL_PLANS = new Intl.ListFormat('en-US', { type: 'conjunction' }).format([
  ...new Set(plansWithFeature('report.whiteLabel').map(getPlanLabel)),
]);

export default function ProfileBranding() {
  const { user } = useAuth();
  // An admin of the cloud has every feature. An admin of a self-hosted copy has the features of
  // its plan, as on the server.
  const cloudAdmin = user?.role === 'admin' && user.plan !== 'selfhost';
  const entitled = cloudAdmin || hasFeature(user?.plan ?? null, 'report.whiteLabel');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveName = useBrandNameSave();
  const uploadLogo = useBrandLogoUpload();
  const removeLogo = useBrandLogoRemove();

  const [brandName, setBrandName] = useState(user?.brandName ?? '');
  const [brandColor, setBrandColor] = useState(user?.brandColor ?? '');

  // Keep the fields in sync when the user record refreshes (e.g. after save).
  useEffect(() => {
    setBrandName(user?.brandName ?? '');
  }, [user?.brandName]);

  useEffect(() => {
    setBrandColor(user?.brandColor ?? '');
  }, [user?.brandColor]);

  if (!entitled) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">White-label reports</CardTitle>
          <CardDescription>Put your own brand on exported PDF reports</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col items-center text-center py-8">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
              <Lock className="h-5 w-5 text-slate-500" />
            </div>
            <p className="font-semibold text-slate-900">
              Available on the {WHITE_LABEL_PLANS} plans
            </p>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              Replace GenReady branding with your own company name and logo on every PDF report you
              hand to clients.
            </p>
            <Button asChild className="mt-4">
              <Link href="/pricing" data-testid="button-branding-upgrade">
                See plans
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
  const logoUrl = user?.brandLogo || null;
  const nameChanged = (user?.brandName ?? '') !== brandName;
  const colorChanged = (user?.brandColor ?? '') !== brandColor;
  const brandingChanged = nameChanged || colorChanged;
  const swatchColor = HEX_COLOR.test(brandColor) ? brandColor : 'transparent';
  const pickerColor = HEX_COLOR.test(brandColor) ? brandColor : DEFAULT_ACCENT;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadLogo.mutate(file);
    // Allow re-selecting the same file after a remove.
    e.target.value = '';
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">White-label reports</CardTitle>
        <CardDescription>
          Your company name and logo appear on exported PDF reports instead of GenReady.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Brand name */}
        <div className="space-y-2">
          <Label htmlFor="brand-name" className="text-slate-600">
            Company / brand name
          </Label>
          <Input
            id="brand-name"
            value={brandName}
            maxLength={120}
            placeholder={user?.name || 'Your company'}
            onChange={(e) => setBrandName(e.target.value)}
            data-testid="input-brand-name"
          />
          <p className="text-xs text-slate-500">
            Leave blank to use your account name ({user?.name}).
          </p>
        </div>

        {/* Brand colour */}
        <div className="space-y-2">
          <Label htmlFor="brand-color" className="text-slate-600">
            Accent colour
          </Label>
          <div className="flex items-center gap-2">
            <input
              id="brand-color"
              type="color"
              value={pickerColor}
              onChange={(e) => setBrandColor(e.target.value)}
              className="h-9 w-9 max-md:h-11 max-md:w-11 cursor-pointer rounded border border-slate-200 p-0"
              data-testid="input-brand-color"
            />
            <Input
              value={brandColor}
              maxLength={7}
              placeholder="#3b82f6"
              onChange={(e) => setBrandColor(e.target.value)}
              className="w-32"
              data-testid="input-brand-color-hex"
            />
            <span
              className="h-9 w-9 shrink-0 rounded-full border border-slate-200"
              style={{ backgroundColor: swatchColor }}
              aria-hidden
              data-testid="swatch-brand-color"
            />
          </div>
          <p className="text-xs text-slate-500">
            Used for the cover rule and score ring on exported PDFs.
          </p>
        </div>

        <Button
          onClick={() =>
            saveName.mutate({ brandName: brandName.trim(), brandColor: brandColor.trim() })
          }
          disabled={!brandingChanged || saveName.isPending}
          data-testid="button-save-brand-name"
        >
          {saveName.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
        </Button>

        <Separator />

        {/* Brand logo */}
        <div className="space-y-3">
          <Label className="text-slate-600">Logo</Label>
          <div className="flex items-center gap-5">
            <div className="flex h-24 w-40 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 overflow-hidden">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Brand logo"
                  className="max-h-full max-w-full object-contain"
                  data-testid="img-brand-logo"
                />
              ) : (
                <span className="text-xs text-slate-500">No logo</span>
              )}
            </div>
            <div className="space-y-2">
              <Button
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadLogo.isPending}
                data-testid="button-upload-logo"
              >
                {uploadLogo.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ImagePlus className="h-4 w-4" />
                )}
                {logoUrl ? 'Replace logo' : 'Upload logo'}
              </Button>
              {logoUrl && (
                <Button
                  variant="ghost"
                  className="text-slate-500 hover:text-red-600"
                  onClick={() => removeLogo.mutate()}
                  disabled={removeLogo.isPending}
                  data-testid="button-remove-logo"
                >
                  <Trash2 className="h-4 w-4" />
                  Remove
                </Button>
              )}
              <p className="text-xs text-slate-500">PNG, JPG or WebP. Max 2MB.</p>
            </div>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileChange}
            className="hidden"
            data-testid="input-logo-file"
          />
        </div>
      </CardContent>
    </Card>
  );
}
