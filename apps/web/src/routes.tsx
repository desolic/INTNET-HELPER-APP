import { createBrowserRouter } from 'react-router'
import { Layout } from './components/Layout'
import { LoginPage } from './features/auth/LoginPage'
import { ForgotPasswordPage, ResetPasswordPage } from './features/auth/PasswordPages'
import { RegisterPage } from './features/auth/RegisterPage'
import { HelperLayout } from './features/helper/HelperLayout'
import { MyShiftsPage } from './features/helper/MyShiftsPage'
import { ProfilePage } from './features/helper/ProfilePage'
import { QrPage } from './features/helper/QrPage'
import { ShiftPlanPage } from './features/helper/ShiftPlanPage'
import { LeadAreaPage, LeadIndexPage, LeadLayout, LeadScanPage } from './features/lead/LeadPages'
import { ImprintPage, PrivacyPage } from './features/legal/pages'
import { NotFoundPage } from './features/NotFoundPage'
import { OrgaPage } from './features/orga/pages'
import { HomePage } from './features/visitor/HomePage'
import { BarsPage, InfoPage, MapPage, NewsPage, ProgramPage } from './features/visitor/pages'

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { index: true, element: <HomePage /> },
      // Besucher (LH-F-70 bis LH-F-75)
      { path: 'programm', element: <ProgramPage /> },
      { path: 'lageplan', element: <MapPage /> },
      { path: 'bars', element: <BarsPage /> },
      { path: 'infos/*', element: <InfoPage /> },
      { path: 'news', element: <NewsPage /> },
      // Konto
      { path: 'anmelden', element: <LoginPage /> },
      { path: 'registrieren', element: <RegisterPage /> },
      { path: 'passwort-vergessen', element: <ForgotPasswordPage /> },
      { path: 'passwort-neu', element: <ResetPasswordPage /> },
      // Helfer (LH-F-01 bis LH-F-15, LH-F-30)
      {
        path: 'helfer',
        element: <HelperLayout />,
        children: [
          { index: true, element: <MyShiftsPage /> },
          { path: 'schichten', element: <ShiftPlanPage /> },
          { path: 'qr', element: <QrPage /> },
          { path: 'profil', element: <ProfilePage /> },
        ],
      },
      // Bereichsleitung (LH-F-80 bis LH-F-82) und Orga
      {
        path: 'bereich',
        element: <LeadLayout />,
        children: [
          { index: true, element: <LeadIndexPage /> },
          { path: ':areaId', element: <LeadAreaPage /> },
          { path: ':areaId/scannen', element: <LeadScanPage /> },
        ],
      },
      { path: 'orga/*', element: <OrgaPage /> },
      { path: 'impressum', element: <ImprintPage /> },
      { path: 'datenschutz', element: <PrivacyPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
