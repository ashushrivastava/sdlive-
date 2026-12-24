import type { ThemeConfig } from 'antd'

// Colour carries meaning here: severity is the only loud colour; the brand is a muted turf green.
export const C = {
  bg: '#f2f5f3',
  surface: '#ffffff',
  ink: '#16211c',
  ink2: '#55615b',
  ink3: '#7d8882',
  line: '#dde3e0',
  brand: '#1e8a5a',
  brandInk: '#145e3d',
  brandWash: '#e6f2ec',
  // chart series (validated: lightness, chroma, CVD and contrast all pass on white)
  sdLive: '#1e8a5a',
  similar: '#5b7fd6',
}

export const SEVERITY: Record<string, { color: string; wash: string; label: string }> = {
  critical: { color: '#b3261e', wash: '#fbe9e7', label: 'Critical' },
  high: { color: '#a85d0c', wash: '#fdf0df', label: 'High' },
  medium: { color: '#4f5d6e', wash: '#eef1f4', label: 'Medium' },
  low: { color: '#6f7b87', wash: '#f4f6f8', label: 'Low' },
  none: { color: '#8b959f', wash: '#f6f7f8', label: 'None' },
}

export const SOURCE_LABEL: Record<string, string> = { sd_live: 'SD Live', similar_app: 'Similar app', test: 'Test' }

export const APP_LABEL: Record<string, string> = {
  'com.sportsdunia_app': 'SD Live',
  'com.cricbuzz.android': 'Cricbuzz',
  'in.cricketexchange.app.cricketexchange': 'CREX',
  'com.july.cricinfo': 'Cricinfo',
  'com.sofascore.results': 'Sofascore',
}

const WORDS: Record<string, string> = {
  ui_ux: 'UI/UX', rewards_coins: 'Rewards and coins', bug_crash: 'Bugs and crashes', app_general: 'App in general',
  spam_irrelevant: 'Spam or irrelevant', all_four_exact: 'All four',
}
export const pretty = (s: string | null | undefined) =>
  !s ? '' : WORDS[s] || (s.charAt(0).toUpperCase() + s.slice(1)).replace(/_/g, ' ')

export const theme: ThemeConfig = {
  token: {
    colorPrimary: C.brand,
    colorText: C.ink,
    colorTextSecondary: C.ink2,
    colorBorder: C.line,
    colorBorderSecondary: '#e7ece9',
    colorBgLayout: C.bg,
    fontFamily: "'Archivo Variable', system-ui, sans-serif",
    fontSize: 14,
    borderRadius: 6,
    borderRadiusLG: 8,
    controlHeight: 34,
  },
  components: {
    Layout: { siderBg: C.ink, headerBg: C.surface, bodyBg: C.bg },
    Menu: {
      darkItemBg: C.ink,
      darkItemSelectedBg: '#25342c',
      darkItemSelectedColor: '#ffffff',
      darkItemColor: '#b9c4be',
      darkItemHoverColor: '#ffffff',
    },
    Table: { headerBg: '#f6f8f7', headerColor: C.ink2, rowHoverBg: '#f3f8f5', cellPaddingBlock: 10 },
    Card: { headerFontSize: 15 },
  },
}
