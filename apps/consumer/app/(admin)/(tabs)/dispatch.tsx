import { useEffect, useState, type ReactNode } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Text, Card, Badge } from "@rapidual/ui";
import { stopKindLabel, STOP_EXCEPTION_LABEL } from "@rapidual/utils";
import { colors } from "@/staff/theme/tokens";
import { ocToday } from "@/staff/lib/ocDate";
import type { StaffProfile } from "@/staff/data/ops";
import { useOps } from "@/staff/store/manifest";

export default function Dispatch() {
  const hydrate = useOps((s) => s.hydrate);
  const ready = useOps((s) => s.ready);
  const error = useOps((s) => s.error);
  const roles = useOps((s) => s.roles);
  const drivers = useOps((s) => s.drivers);
  const stops = useOps((s) => s.world.stops);
  const assignStop = useOps((s) => s.assignStop);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { if (!ready) void hydrate(); }, [hydrate, ready]);

  const today = ocToday();
  const canAssign = roles.admin;
  const todays = stops.filter((s) => s.serviceDate === today);
  const later = stops.filter((s) => s.serviceDate > today);
  const unassigned = todays.filter((s) => !s.assignedDriverId);
  const byDriver = new Map<string, typeof todays>();
  for (const stop of todays) {
    if (!stop.assignedDriverId) continue;
    const list = byDriver.get(stop.assignedDriverId) ?? [];
    list.push(stop);
    byDriver.set(stop.assignedDriverId, list);
  }
  const exceptions = todays.filter((s) => s.status === "exception").length;
  const done = todays.filter((s) => s.status === "completed" || s.status === "exception").length;
  const nameOf = (id: string) => drivers.find((d) => d.id === id)?.name ?? "Assigned driver";
  const isOnline = (id: string) => drivers.some((d) => d.id === id && d.online);

  const assign = async (stopId: string, driverId: string, serviceDate?: string) => {
    const err = await assignStop(stopId, driverId, serviceDate);
    setMessage(err);
  };

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-10" showsVerticalScrollIndicator={false}>
        <Text variant="label" className="pt-3">TODAY</Text>
        <Text variant="title" className="mt-1 mb-4">Assign stops</Text>

        {error ? <Text className="text-danger mb-4">{error}</Text> : null}
        {!canAssign ? (
          <Text variant="caption" className="mb-4">You can see today's stops. Only an admin can assign them.</Text>
        ) : null}
        {message ? <Text className="text-primary text-sm mb-4">{message}</Text> : null}

        <View className="flex-row gap-3 mb-5">
          <Card className="flex-1 items-center py-4">
            <Text variant="title" className="text-primary">{todays.length}</Text>
            <Text variant="caption" className="mt-1">Stops</Text>
          </Card>
          <Card className="flex-1 items-center py-4">
            <Text variant="title">{done}</Text>
            <Text variant="caption" className="mt-1">Finished</Text>
          </Card>
          <Card className="flex-1 items-center py-4">
            <Text variant="title" className={exceptions ? "text-primary" : ""}>{exceptions}</Text>
            <Text variant="caption" className="mt-1">Exceptions</Text>
          </Card>
        </View>

        <Text variant="heading" className="mb-3">Unassigned</Text>
        {unassigned.length === 0 ? <Text variant="caption" className="mb-4">Every stop today has a driver.</Text> : null}
        {unassigned.map((stop) => (
          <StopCard key={stop.id} title={stop.customerName} detail={`${stopKindLabel(stop.kind)} · ${stop.address}`} badge="Open">
            {canAssign ? <DriverChoices drivers={drivers} onPick={(driverId) => void assign(stop.id, driverId, today)} /> : null}
          </StopCard>
        ))}

        <Text variant="heading" className="mt-2 mb-3">Routes</Text>
        {[...byDriver.entries()].map(([driverId, list]) => (
          <View key={driverId} className="mb-4">
            <View className="flex-row items-center mb-2" testID={`driver-row-${driverId}`}>
              <View className="w-2.5 h-2.5 rounded-full mr-2" style={{ backgroundColor: isOnline(driverId) ? colors.success : colors.ink3 }} />
              <Text variant="label">
                {nameOf(driverId)} · {isOnline(driverId) ? "Online" : "Offline"} · {list.every((s) => s.acceptedAt || s.status === "completed" || s.status === "exception") ? "Accepted" : "Not accepted yet"}
              </Text>
            </View>
            {list.sort((a, b) => a.seq - b.seq).map((stop) => (
              <StopCard
                key={stop.id}
                title={`${stop.seq}. ${stop.customerName}`}
                detail={`${stopKindLabel(stop.kind)} · ${stop.address}`}
                badge={stop.status === "exception" && stop.exception ? STOP_EXCEPTION_LABEL[stop.exception] : stop.status}
              >
                {canAssign ? <DriverChoices drivers={drivers} onPick={(id) => void assign(stop.id, id, today)} /> : null}
              </StopCard>
            ))}
          </View>
        ))}
        {byDriver.size === 0 ? <Text variant="caption">No driver has a stop today yet.</Text> : null}

        {later.length > 0 ? (
          <>
            <Text variant="heading" className="mt-4 mb-3">Later</Text>
            {later.map((stop) => (
              <StopCard key={stop.id} title={stop.customerName} detail={`${stop.serviceDate} · ${stopKindLabel(stop.kind)}`} badge="Upcoming">
                {canAssign ? <DriverChoices drivers={drivers} onPick={(driverId) => void assign(stop.id, driverId, stop.serviceDate)} /> : null}
              </StopCard>
            ))}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function StopCard({
  title,
  detail,
  badge,
  children,
}: {
  title: string;
  detail: string;
  badge: string;
  children?: ReactNode;
}) {
  return (
    <Card className="mb-3">
      <View className="flex-row items-center">
        <View className="flex-1">
          <Text variant="heading" className="text-base">{title}</Text>
          <Text variant="caption" className="mt-0.5">{detail}</Text>
        </View>
        <Badge label={badge} tone="navy" />
      </View>
      {children}
    </Card>
  );
}

function DriverChoices({
  drivers,
  onPick,
}: {
  drivers: StaffProfile[];
  onPick: (id: string) => void;
}) {
  if (drivers.length === 0) {
    return <Text variant="caption" className="mt-3">No drivers yet.</Text>;
  }
  return (
    <View className="flex-row flex-wrap gap-2 mt-3">
      {drivers.map((driver) => (
        <Pressable key={driver.id} onPress={() => onPick(driver.id)} className="flex-row items-center rounded-full bg-primary px-3 py-2">
          <Ionicons name="person" size={14} color={colors.navy900} />
          <Text className="text-navy-900 text-xs font-bold ml-1">{driver.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}
