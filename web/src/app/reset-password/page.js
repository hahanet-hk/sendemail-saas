'use client';
import ConsoleAuthView from '../console/ConsoleAuthView';
export default function R() { return <ConsoleAuthView onSuccess={() => { window.location.href = '/'; }} />; }
