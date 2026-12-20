import React from 'react';
import { Platform } from 'react-native';
import { Tabs } from 'expo-router';
import {
  BarChart3,
  ClipboardList,
  PackageSearch,
  MessageSquareCheck,
  User,
} from 'lucide-react-native';
import { colors, shadows, typography } from '../../src/theme';

export const unstable_settings = {
  initialRouteName: 'analytics',
};

export default function AdminLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primaryDark,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.borderDark,
          borderTopWidth: 1,
          height: Platform.OS === 'ios' ? 80 : 66,
          paddingBottom: Platform.OS === 'ios' ? 20 : 8,
          paddingTop: 7,
          ...shadows.md,
        },
        tabBarLabelStyle: {
          fontSize: 10.5,
          fontWeight: typography.weights.semibold,
        },
      }}
    >
      <Tabs.Screen
        name="analytics"
        options={{
          title: 'Analytics',
          tabBarIcon: ({ color, size }) => <BarChart3 size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="complaints"
        options={{
          title: 'Complaints',
          tabBarIcon: ({ color, size }) => <ClipboardList size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="lost-found"
        options={{
          title: 'Lost & Found',
          tabBarIcon: ({ color, size }) => <PackageSearch size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="feedback"
        options={{
          title: 'Feedback',
          tabBarIcon: ({ color, size }) => <MessageSquareCheck size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, size }) => <User size={size - 2} color={color} />,
        }}
      />
      {/* Legacy redirect route */}
      <Tabs.Screen
        name="dashboard"
        options={{
          href: null,
        }}
      />
    </Tabs>
  );
}
