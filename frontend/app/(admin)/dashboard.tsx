import React from 'react';
import { Redirect } from 'expo-router';

export default function AdminDashboardRedirect() {
  return <Redirect href="/(admin)/analytics" />;
}
