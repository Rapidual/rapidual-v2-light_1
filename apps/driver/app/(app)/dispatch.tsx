import { useEffect, useState, type ReactNode } from "react";
import { View, ScrollView, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Text, Card, Badge } from "@rapidual/ui";
import { stopKindLabel, STOP_EXCEPTION_LABEL } from "@rapidual/utils";
import { colors } from "@/theme/tokens";
import { DeskBar } from "@/components/DeskBar";
import { ocToday } from "@/lib/ocDate";
import { useOps } from "@/store/manifest";

export default function Dispatch() {
  const hydrate = useOps((s) => s.hydrate);
  const setDesk = useOps((s) => s.setDesk);
  useEffect(() => { setDesk("admin"); }, [setDesk]);
  const ready = useOps((s) => s.ready);
  const live = useOps((s) => s.live);
  const sample = useOps((s) => s.sample);
  const error = useOps((s) => s.error);
  const roles = useOps((s) => s.roles);
  const drivers = useOps((s) => s.drivers);
  const stops = useOps((s) => s.world.stops);
  const assignStop = useOps((s) => s.assignStop);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { if (!ready) void hydrate(); }, [hydrate, ready]);

  const today = ocToday();
  const canAssign = !live || roles.admin;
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

  const assign = async (stopId: string, driverId: string, serviceDate?: string) => {
    const err = await assignStop(stopId, driverId, serviceDate);
    setMessage(err);
  };

  return (
    <SafeAreaView className="flex-1 bg-navy-900" edges={["top"]}>
      <ScrollView className="flex-1 px-5" contentContainerClassName="pb-10" showsVerticalScrollIndicator={false}>
        <Text variant="label" className="pt-3">TODAY</Text>
        <Text variant="title" className="mt-1 mb-4">Assign stops</Text>
        <DeskBar current="admin" />

        {sample ? (
          <Text variant="caption" className="mb-4">Demo board. Assignments stay on this device until a profile with is_admin signs in.</Text>
        ) : null}
        {error ? <Text className="text-danger mb-4">{error}</Text> : null}
        {!canAssign ? (
          <Text variant="caption" className="mb-4">You can see today's stops. Only an admin can assign them.</Text>
        ) : null}
        {message ? <Text className="text-orange-400 text-sm mb-4">{message}</Text> : null}

        <View className="flex-row gap-3 mb-5">
          <Card className="flex-1 items-center py-4">
            <Text variant="title" className="text-orange-400">{todays.length}</Text>
            <Text variant="caption" className="mt-1">Stops</Text>
          </Card>
          <Card className="flex-1 items-center py-4">
            <Text variant="title">{done}</Text>
            <Text variant="caption" className="mt-1">Finished</Text>
          </Card>
          <Card className="flex-1 items-center py-4">
            <Text variant="title" className={exceptions ? "text-orange-400" : ""}>{exceptions}</Text>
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
            <Text variant="label" className="mb-2">{nameOf(driverId)}</Text>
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
                {canAssign ? <DriverChoices drivers={drivers} onPick={(driverId) => void assign(stop.id, driverId, today)} /> : null}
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
  drivers: { id: string; name: string }[];
  onPick: (id: string) => void;
}) {
  if (drivers.length === 0) {
    return <Text variant="caption" className="mt-3">No driver profiles yet. Set is_driver in SQL.</Text>;
  }
  return (
    <View className="flex-row flex-wrap gap-2 mt-3">
      {drivers.map((driver) => (
        <Pressable key={driver.id} onPress={() => onPick(driver.id)} className="flex-row items-center rounded-full bg-orange-500 px-3 py-2">
          <Ionicons name="person" size={14} color={colors.navy900} />
          <Text className="text-navy-900 text-xs font-bold ml-1">{driver.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}
