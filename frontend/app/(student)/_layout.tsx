import React from 'react';
import { Tabs } from 'expo-router';
import {
  LayoutDashboard,
  Camera,
  FileText,
  Bot,
  Search,
  User,
} from 'lucide-react-native';
import { colors, typography } from '../../src/theme';

export default function StudentLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          height: 64,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: typography.weights.semibold,
        },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color, size }) => <LayoutDashboard size={size - 1} color={color} />,
        }}
      />
      <Tabs.Screen
        name="complaints"
        options={{
          title: 'Complaints',
          tabBarIcon: ({ color, size }) => <FileText size={size - 1} color={color} />,
        }}
      />
      <Tabs.Screen
        name="lost-found-chat"
        options={{
          title: 'AI Chat',
          tabBarIcon: ({ color, size }) => <Bot size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="lost-found"
        options={{
          title: 'Lost & Found',
          tabBarIcon: ({ color, size }) => <Search size={size - 1} color={color} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, size }) => <User size={size - 1} color={color} />,
        }}
      />
      <Tabs.Screen
        name="submit"
        options={{
          title: 'Report Issue',
          tabBarIcon: ({ color, size }) => <Camera size={size - 1} color={color} />,
        }}
      />
    </Tabs>
  );
}
